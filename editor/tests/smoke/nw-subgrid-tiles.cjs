#!/usr/bin/env node
// Sub-grid tile placement in the real editor and the real game: picked in the palette, laid and hovered with
// the mouse, undone, kept through Map Properties' resize and its undo, saved, and drawn by the game at the
// same map pixels while the map still paints in chunks.
//   node tests/smoke/nw-subgrid-tiles.cjs --nw-root=<NW.js SDK> [--evidence=<path prefix for pictures>]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebDriverClient } = require('./webdriver-client.cjs');
const root = path.resolve(__dirname, '../../..');
const option = name => process.argv.find(argument => argument.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const sdkRoot = path.resolve(option('nw-root') || process.env.NWJS_SDK_ROOT || path.join(root, 'nwjs-linux'));
const evidence = option('evidence') || path.join(os.tmpdir(), 'rr-subgrid-tiles');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-subgrid-tiles-'));
const source = path.join(root, 'template/Demo'), project = path.join(temp, 'Demo');
const mapFile = path.join(project, 'data/Map001.json');
const driver = new WebDriverClient(path.join(sdkRoot, 'chromedriver'));
const check = (name, actual, expected = true) => { assert.deepEqual(actual, expected, name); console.log('PASS', name); };
const pause = (ms = 200) => new Promise(resolve => setTimeout(resolve, ms));
const picture = async name => fs.writeFileSync(`${evidence}-${name}.png`, Buffer.from(await driver.sessionRequest('GET', '/screenshot'), 'base64'));
const session = (app, profile) => driver.createSession({ browserName: 'chrome', 'goog:chromeOptions': {
    args: [`nwapp=${app}`, `user-data-dir=${temp}/${profile}`, 'no-first-run'] } });
const laid = () => driver.execute('return (reactor.tilemapManager.currentMap.rrTileDecals||[]).map(d=>[d.tileId,d.x,d.y,d.flip||0]);');
/** The mouse at a map pixel, moved there and, with `press`, clicked. */
const mouse = async (x, y, press) => {
    const at = await driver.execute(`const t=reactor.tilemapManager,c=t.app.canvas,r=c.getBoundingClientRect(),p=t.container.toGlobal({x:arguments[0],y:arguments[1]}),s=t.app.renderer.screen;
        return {x:Math.round(r.left+p.x*r.width/s.width),y:Math.round(r.top+p.y*r.height/s.height)};`, [x, y]);
    const actions = [{ type: 'pointerMove', duration: 0, origin: 'viewport', ...at }];
    if (press) actions.push({ type: 'pause', duration: 60 }, { type: 'pointerDown', button: 0 }, { type: 'pointerUp', button: 0 });
    await driver.sessionRequest('POST', '/actions', { actions: [{ type: 'pointer', id: 'mouse', parameters: { pointerType: 'mouse' }, actions }] });
    await pause();
};
const snap = mode => driver.execute(`const s=document.getElementById('map-snap-mode');s.value=arguments[0];s.dispatchEvent(new Event('change'));return s.value;`, [mode]);
const pick = (layer, from, to) => driver.execute(`const p=reactor.tilesetPaletteViewer;p.selectLayer(arguments[0]);p.updateTileSelection(arguments[1],arguments[2]);reactor.uiManager.setDrawTool('pencil');`, [layer, from, to]);
const settled = (body, args = []) => driver.executeAsync(`const done=arguments[arguments.length-1];(async()=>{${body}})().then(v=>done(v===undefined?true:v),e=>done({error:String(e.stack)}));`, args);

(async () => {
    try {
        fs.mkdirSync(project);
        for (const name of ['data', 'js', 'icon']) fs.cpSync(path.join(source, name), path.join(project, name), { recursive: true });
        for (const name of ['img', '3d', 'effects', 'audio', 'fonts', 'movies', 'css']) {
            if (fs.existsSync(path.join(source, name))) fs.symlinkSync(path.join(source, name), path.join(project, name));
        }
        for (const name of ['index.html', 'package.json', 'project.rpgreactor']) fs.copyFileSync(path.join(source, name), path.join(project, name));
        // A flat, empty map with plain ground.
        const map = JSON.parse(fs.readFileSync(mapFile, 'utf8').replace(/^\uFEFF/, ''));
        Object.assign(map, { width: 12, height: 10, note: '', events: [null], parallaxName: '', parallaxShow: false, encounterList: [], autoplayBgm: false, autoplayBgs: false });
        map.data = new Array(12 * 10 * 6).fill(0).fill(1540, 0, 120);
        for (const key of Object.keys(map)) if (key.startsWith('rr')) delete map[key];
        fs.writeFileSync(mapFile, JSON.stringify(map));
        fs.rmSync(mapFile.replace('.json', '.r3d.json'), { force: true });
        // The player starts inside it, so resizing asks nothing about that.
        const systemFile = path.join(project, 'data/System.json'), system = JSON.parse(fs.readFileSync(systemFile, 'utf8').replace(/^\uFEFF/, ''));
        Object.assign(system, { startMapId: 1, startX: 1, startY: 1 });
        fs.writeFileSync(systemFile, JSON.stringify(system));

        await driver.start();
        await session(path.join(root, 'editor'), 'profile');
        await driver.setScriptTimeout(60000);
        await driver.waitForScript('return !!window.reactor?.projectController && getComputedStyle(document.getElementById("splash-screen")).display==="none";', [], { timeout: 90000 });
        check('the map opens', await settled(`window.__errors=[];addEventListener('error',e=>{if(!/^ResizeObserver loop/.test(e.message))__errors.push(String(e.error?.stack||e.message));});
            addEventListener('unhandledrejection',e=>__errors.push(String(e.reason?.stack||e.reason)));
            const pc=reactor.projectController;pc.currentProject=await reactor.projectManager.loadProject(arguments[0]);pc.projectLoaded=true;
            await reactor.uiManager.showEditorUI();await pc.populateProjectUI();await reactor.applyMap3DViewPreference(false);
            await pc.loadMap(1,{skipDirtyCheck:true});return !!reactor.tilemapManager.currentMap&&!!reactor.mapEditor;`, [project]));
        await pause(800);

        await pick('B', { x: 1, y: 1 }, { x: 2, y: 2 });
        check('the toolbar takes 1/2', await snap('half'), 'half');
        await mouse(80, 80);
        check('the preview stands on the half cell', await driver.execute('const p=reactor.mapEditor.tilePreviewContainer,b=p.children[0];return [p.visible,p.children.length,b.x-24,b.y-24];'), [true, 5, 72, 72]);
        await picture('preview');
        await mouse(80, 80, true);
        const block = [[9, 72, 72, 0], [10, 120, 72, 0], [17, 72, 120, 0], [18, 120, 120, 0]];
        check('a press lays the block there', await laid(), block);
        await driver.execute(`reactor.mapEditor.transformBrush('flipH');`);
        await snap('pixel');
        await mouse(301, 85, true);
        const mirrored = (await laid()).slice(4);
        check('the mirrored block is laid out mirrored', mirrored.map(([id, x, , flip]) => [id, x - mirrored[1][1], flip]), [[9, 48, 1], [10, 0, 1], [17, 48, 1], [18, 0, 1]]);
        await pick('A', { x: 0, y: 0, layer: 'A2' }, { x: 0, y: 0, layer: 'A2' });
        const before = await driver.execute('return reactor.tilemapManager.currentMap.data[8*12+9];');
        await mouse(9 * 48 + 20, 8 * 48 + 20, true);
        const autotile = await driver.execute('return [reactor.tilemapManager.currentMap.data[8*12+9],(reactor.tilemapManager.currentMap.rrTileDecals||[]).length];');
        assert.notEqual(autotile[0], before);
        check('an autotile is painted on the grid', autotile[1], 8);
        await driver.execute(`reactor.tilesetPaletteViewer.selectLayer('R');reactor.projectController.getRegionManager().selectRegion(7);`);
        await mouse(5 * 48 + 10, 7 * 48 + 10, true);
        check('a region is painted on the grid', await driver.execute('const m=reactor.tilemapManager.currentMap;return [m.data[(5*10+7)*12+5],m.rrTileDecals.length];'), [7, 8]);
        await pick('B', { x: 1, y: 1 }, { x: 1, y: 1 });
        await driver.execute('reactor.mapEditor.setEraserMode(true);');
        await mouse(mirrored[1][1] + 10, mirrored[1][2] + 10, true);
        check('the eraser takes one', (await laid()).length, 7);
        await driver.execute('reactor.mapEditor.setEraserMode(false);reactor.mapEditor.undo();');
        const all = await laid();
        check('undo brings it back', all.length, 8);
        await picture('laid');

        check('Map Properties resizes the map', await settled(`const pc=reactor.projectController;await pc.editMap(1);
            const set=(id,v)=>{const e=document.getElementById(id);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}));e.dispatchEvent(new Event('change',{bubbles:true}));};
            set('map-width-input',14);set('map-height-input',13);
            const cells=[...document.querySelectorAll('.map-anchor-cell')];cells[cells.length-1].click();
            const saving=pc.saveMapProperties(),timer=setInterval(()=>{document.getElementById('rr-themed-dialog-close')?.click();},100);
            const ok=await saving;clearInterval(timer);document.getElementById('map-properties-cancel-btn')?.click();const m=reactor.tilemapManager.currentMap;return [ok!==false,m.width,m.height];`), [true, 14, 13]);
        await pause(500);
        const moved = all.map(([id, x, y, flip]) => [id, x + 96, y + 144, flip]);
        check('the tiles moved with the content', await laid(), moved);
        check('and are drawn there', await driver.execute('return reactor.tilemapManager.layers.decalsLower.children.concat(reactor.tilemapManager.layers.decalsUpper.children).length;'), 8);
        await driver.execute('reactor.mapEditor.undo();');
        await driver.waitForScript('return reactor.tilemapManager.currentMap.width===12;', [], { timeout: 15000 });
        await pause(500);
        check('undoing the resize puts them back', await laid(), all);
        await driver.execute('reactor.mapEditor.redo();');
        await driver.waitForScript('return reactor.tilemapManager.currentMap.width===14;', [], { timeout: 15000 });
        await pause(500);
        check('redoing it moves them again', await laid(), moved);
        check('switching the feature off hides them and locks the snap choice', await driver.execute(`const s=reactor.databaseManager.getSystem(),e=reactor.databaseEditorUI,had=s.rrFeatures;
            s.rrFeatures={...had,subgridTiles:false};reactor.mapEditor.syncSubgridFeature();const l=reactor.tilemapManager.layers,c=document.getElementById('map-snap-mode');
            const off=[l.decalsLower.children.length+l.decalsUpper.children.length,c.value,c.disabled];
            if(had)s.rrFeatures=had;else delete s.rrFeatures;reactor.mapEditor.syncSubgridFeature();return [...off,l.decalsLower.children.length+l.decalsUpper.children.length,c.disabled];`), [0, 'grid', true, 8, false]);
        check('the map saves', await settled('return (await reactor.projectController.saveProject())!==false;'));
        check('with its tiles in the file', JSON.parse(fs.readFileSync(mapFile, 'utf8')).rrTileDecals.map(d => [d.tileId, d.x, d.y, d.flip || 0]), moved);
        check('the editor has no errors', await driver.execute('return __errors;'), []);

        await driver.sessionRequest('DELETE', '');
        await session(project, 'game-profile');
        await driver.setScriptTimeout(60000);
        await driver.waitForScript('return !!window.$gameActors && !!window.SceneManager?._scene?._started;', [], { timeout: 90000 });
        await driver.execute('DataManager.setupNewGame();SceneManager.goto(Scene_Map);');
        await driver.waitForScript('return SceneManager._scene instanceof Scene_Map&&SceneManager._scene.isStarted()&&!!SceneManager._scene._spriteset?._tilemap?._rrChunks?.decals;', [], { timeout: 60000 });
        // Faded in, and every sheet there.
        await driver.waitForScript('const s=SceneManager._scene;return !s._fadeDuration&&$gameScreen.brightness()===255&&s._spriteset._tilemap.isReady()&&!s.isFading?.();', [], { timeout: 30000 });
        await pause(500);
        const game = await driver.execute(`const t=SceneManager._scene._spriteset._tilemap,s=$reactorTilemapStats,d=t._rrChunks.decals,out=[];
            for(const part of [d.lower,d.upper])if(part)for(let n=0;n<part.count;n++){const xs=[0,2,4,6].map(i=>part.quads.positions[n*8+i]),ys=[1,3,5,7].map(i=>part.quads.positions[n*8+i]);out.push([Math.min(...xs),Math.min(...ys)]);}
            return {chunked:s.chunked,why:s.chunkFallback,out};`);
        check('the game paints the map in chunks', [game.chunked, game.why], [true, '']);
        const order = list => list.map(([x, y]) => `${x},${y}`).sort();
        check('and every tile at its map pixel', order(game.out), order(moved.map(([, x, y]) => [x, y])));
        await picture('game');
        // Seen, not only placed: the picture changes where a tile stands once the tiles are taken away.
        const seen = await driver.execute(`const t=SceneManager._scene._spriteset._tilemap,at=arguments[0],read=()=>{Graphics.app.renderer.render(Graphics.app.stage);
            const c=document.createElement('canvas');c.width=Graphics.width;c.height=Graphics.height;const x=c.getContext('2d');x.drawImage(Graphics.app.canvas||Graphics.app.view,0,0,c.width,c.height);
            const k=t.origin;return at.map(([,px,py])=>x.getImageData(px-Math.ceil(k.x),py-Math.ceil(k.y),48,48).data.join());};
            const shown=read(),kept=$dataMap.rrTileDecals;t.setTileDecals(null);t.update();const bare=read();t.setTileDecals(kept);t.update();return shown.map((s,i)=>s!==bare[i]);`, [moved]);
        check('and every tile is seen', seen, moved.map(() => true));
        console.log('All checks passed. Pictures:', evidence);
    } finally {
        await driver.close().catch(() => {});
        fs.rmSync(temp, { recursive: true, force: true });
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
