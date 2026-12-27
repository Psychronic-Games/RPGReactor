#!/usr/bin/env node
/**
 * The touch layout and the game's on-screen controls under real fingers (CDP touch events), at a phone's size:
 * Options, the quick bar, the drawer, the Database's footer, painting against pinching; then the Demo as a game,
 * its D-pad through the dead zone, two thumbs at once, and Touch UI switched in the options.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebDriverClient } = require('./webdriver-client.cjs');
const root = path.resolve(__dirname, '../../..');
const option = name => process.argv.find(argument => argument.startsWith('--' + name + '='))?.split('=').slice(1).join('=');
const sdkRoot = path.resolve(option('nw-root') || process.env.NWJS_SDK_ROOT || path.join(root, 'nwjs-linux'));
const appRoot = path.resolve(option('app-root') || path.join(root, 'editor'));
const evidence = path.resolve(option('evidence') || path.join(os.tmpdir(), 'rr-touch-ui'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-touch-ui-'));
const project = path.join(temp, 'Demo');
const driver = new WebDriverClient(path.join(sdkRoot, 'chromedriver'));

(async () => {
    const cdp = (cmd, params = {}) => driver.sessionRequest('POST', '/goog/cdp/execute', { cmd, params });
    const fingers = (type, ...points) => cdp('Input.dispatchTouchEvent', { type, touchPoints: points.map(([id, x, y]) => ({ id, x: Math.round(x), y: Math.round(y) })) });
    const pause = (ms = 150) => new Promise(resolve => setTimeout(resolve, ms));
    const run = (script, ...args) => driver.execute(script, args);
    const phone = (width, height) => cdp('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const shot = async name => fs.writeFileSync(`${evidence}-${name}.png`, Buffer.from(await driver.sessionRequest('GET', '/screenshot'), 'base64'));
    const check = (name, value, expected = true) => { assert.deepEqual(value, expected, name); console.log('PASS', name); };
    /** Whether what is seen at an element's middle is that element. */
    const onTop = selector => run(`const e=document.querySelector(arguments[0]),r=e.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return r.width>0&&r.bottom<=innerHeight&&r.right<=innerWidth&&(h===e||e.contains(h));`, selector);
    const middle = selector => run('const r=document.querySelector(arguments[0]).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];', selector);
    const tap = async (x, y) => { await fingers('touchStart', [1, x, y]); await pause(60); await fingers('touchEnd'); await pause(); };
    try {
        fs.cpSync(path.join(root, 'template/Demo'), project, { recursive: true, dereference: true });
        fs.rmSync(path.join(project, '.rpgreactor.lock'), { force: true });
        const mapFile = path.join(project, 'data/Map001.json'), map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
        map.width = map.height = 40; map.data = new Array(40 * 40 * 6).fill(0).fill(2816, 0, 1600); map.note = ''; map.events = [null]; delete map.reactor3d;
        fs.writeFileSync(mapFile, JSON.stringify(map));
        fs.rmSync(path.join(project, 'data/Map001.r3d.json'), { force: true });
        const systemFile = path.join(project, 'data/System.json'), system = JSON.parse(fs.readFileSync(systemFile, 'utf8'));
        Object.assign(system, { startMapId: 1, startX: 20, startY: 20 });
        fs.writeFileSync(systemFile, JSON.stringify(system));

        await driver.start();
        const session = (app, profile) => driver.createSession({ browserName: 'chrome', 'goog:chromeOptions': { args: [`nwapp=${app}`, `user-data-dir=${temp}/${profile}`, 'no-first-run'] } });
        await session(appRoot, 'profile');
        await driver.setScriptTimeout(120000);
        await driver.waitForScript('return !!window.reactor?.databaseEditorUI && getComputedStyle(document.getElementById("splash-screen")).display === "none";', [], { timeout: 90000 });
        await run(`window.__errors=[];addEventListener('error',e=>{if(e.error)__errors.push(String(e.error.stack||e.error));});addEventListener('unhandledrejection',e=>__errors.push(String(e.reason)));`);

        await run(`const o=reactor.optionsManager;o.show();const s=document.querySelector('.rr-opt-touch-ui');s.value='on';s.dispatchEvent(new Event('change',{bubbles:true}));`);
        check('Options turns the touch layout on and saves it', await run(`return [document.body.classList.contains('rr-touch-ui'),JSON.parse(localStorage.getItem('rr-settings')).touchUI];`), [true, 'on']);
        await run('reactor.optionsManager.close();');
        await phone(412, 860); await pause(400);
        check('the welcome screen has no quick bar', await run(`return document.getElementById('rr-touch-bar').getBoundingClientRect().height;`), 0);

        const opened = await driver.executeAsync(`const done=arguments[arguments.length-1];(async()=>{
            const pc=reactor.projectController,loaded=await pc.projectManager.loadProject(arguments[0]);
            if(!loaded||!pc.acquireProjectLock(loaded.path))throw new Error('Could not open disposable project');
            pc.currentProject=loaded;pc.lastLoadedProjectPath=null;pc.rememberMap3DView(1,false);
            await pc.uiManager.showEditorUI();await pc.populateProjectUI();await pc.loadMap(1,{skipDirtyCheck:true});
            reactor.databaseEditorUI.setCurrentProject(loaded);return true;
        })().then(done,e=>done({error:String(e.stack)}));`, [project]);
        assert.equal(opened, true, JSON.stringify(opened));
        await pause(600); await shot('map');
        check('an open project has the quick bar', await onTop('[data-touch-action="drawer"]'));
        check('the quick bar takes no more of the map than is kept for it', await run(`return document.getElementById('rr-touch-bar').getBoundingClientRect().top>=document.getElementById('canvas-container').getBoundingClientRect().bottom-1;`));
        await tap(...await middle('[data-touch-action="drawer"]')); await pause(300); await shot('drawer');
        check('Panels opens the drawer over the map', await onTop('#maps-section'));
        await tap(400, 300); await pause(300);
        check('a tap beside the drawer closes it', await run(`return document.body.classList.contains('rr-touch-drawer-open');`), false);

        // One finger paints; two zoom and scroll and paint nothing.
        await tap(...await middle('[data-touch-action="pencil"]'));
        await run(`const v=reactor.mapEditor.tilesetPaletteViewer;v.setLayer?.('A');v.selectedTiles=[{layer:'A2',x:1,y:0}];window.__tm=reactor.projectController.getTilemapManager();
            window.__sum=()=>__tm.currentMap.data.reduce((s,v,i)=>(s*31+v*(i+1))%1000000007,0);`);
        const box = await run(`const r=document.querySelector('#canvas-container canvas').getBoundingClientRect();return [r.x,r.y,r.width,r.height];`);
        const cx = box[0] + box[2] / 2, cy = box[1] + box[3] / 2;
        const before = await run('return __sum();');
        await tap(cx, cy);
        const painted = await run('return __sum();');
        assert.notEqual(painted, before, 'one finger paints a tile'); console.log('PASS one finger paints a tile');
        const view = () => run('return {scale:__tm.container.scale.x,x:__tm.container.x,y:__tm.container.y,undo:reactor.mapEditor.undoStack.length,redo:reactor.mapEditor.redoStack.length};');
        await run('__tm.setViewportTransform(-600,-600,1);');
        // A step waiting to be redone, and any note the history shows.
        await tap(cx, cy + 150); await run('reactor.mapHistory.undo();window.__steps=0;const step=reactor.mapHistory.onStep;reactor.mapHistory.onStep=s=>{__steps++;step(s);};');
        assert.equal(await run('return __sum();'), painted);
        const start = await view();
        await fingers('touchStart', [1, cx - 40, cy + 60]);
        await fingers('touchStart', [1, cx - 40, cy + 60], [2, cx + 40, cy + 60]);
        for (let step = 1; step <= 8; step++) await fingers('touchMove', [1, cx - 40 - step * 5, cy + 60], [2, cx + 40 + step * 5, cy + 60]);
        await fingers('touchEnd'); await pause(300);
        const zoomed = await view(); await shot('pinch');
        assert.ok(Math.abs(zoomed.scale - 2) < 0.1, `spreading two fingers to twice as far zooms to twice the size: ${zoomed.scale}`); console.log('PASS pinch zooms', zoomed.scale);
        check('the pinch painted nothing and left the history alone', [await run('return __sum();'), zoomed.undo, zoomed.redo], [painted, start.undo, 1]);
        check('and announced no undo', await run('return __steps;'), 0);
        await fingers('touchStart', [1, cx - 40, cy]);
        await fingers('touchStart', [1, cx - 40, cy], [2, cx + 40, cy]);
        for (let step = 1; step <= 8; step++) await fingers('touchMove', [1, cx - 40 + step * 5, cy - step * 10], [2, cx + 40 + step * 5, cy - step * 10]);
        await fingers('touchEnd'); await pause(300);
        const moved = await view();
        check('two fingers scroll the map', [Math.round(moved.x - zoomed.x), Math.round(moved.y - zoomed.y), moved.scale === zoomed.scale], [40, -80, true]);
        await tap(cx, cy + 100);
        assert.notEqual(await run('return __sum();'), painted, 'and one paints again'); console.log('PASS one finger paints again');

        // The Database in the page, as the browser build has it.
        for (const web of [false, true]) {
            await run(`nw.Window.open=null;document.documentElement.classList.toggle('rr-web',arguments[0]);`, web);
            await run(`reactor.uiManager.handleToolbarAction('open-database');`); await pause(500); await shot(web ? 'database-web' : 'database');
            for (const id of ['ok', 'cancel', 'apply']) check(`Database ${id} is on screen and uncovered${web ? ' (browser build)' : ''}`, await onTop(`#database-${id}-btn`));
            check('the page list is a strip across the top', await run(`const n=document.getElementById('database-navigation').getBoundingClientRect(),c=document.querySelector('.database-content').getBoundingClientRect();return n.width>=c.width-2&&n.height<=110;`));
            await tap(...await middle('#database-cancel-btn')); await pause(300);
            check('and a tap on Cancel closes it', await run(`return document.getElementById('database-viewer').getBoundingClientRect().height;`), 0);
        }
        check('the editor reported no error', await run('return __errors;'), []);
        await driver.sessionRequest('DELETE', '');

        // The game.
        for (const file of fs.readdirSync(path.join(root, 'runtime')).filter(name => /^reactor_.*\.js$/.test(name))) fs.copyFileSync(path.join(root, 'runtime', file), path.join(project, 'js', file));
        system.rrTouchUI = 'always'; // this machine may have no touch screen
        fs.writeFileSync(systemFile, JSON.stringify(system));
        await session(project, 'game');
        await driver.waitForScript('return !!window.SceneManager?._scene && !(SceneManager._scene instanceof Scene_Boot);', [], { timeout: 90000 });
        await phone(860, 412);
        await run(`window.__errors=[];addEventListener('error',e=>{if(e.error)__errors.push(String(e.error.stack||e.error));});addEventListener('unhandledrejection',e=>__errors.push(String(e.reason)));
            DataManager.setupNewGame();SceneManager.goto(Scene_Map);`);
        await driver.waitForScript('return SceneManager._scene instanceof Scene_Map && SceneManager._scene.isStarted() && !SceneManager.isSceneChanging() && SceneManager._scene._fadeDuration===0;', [], { timeout: 60000 });
        await run(`window.__taps=0;const set=$gameTemp.setDestination;$gameTemp.setDestination=function(){__taps++;return set.apply(this,arguments);};
            window.__cancels=0;const cancel=TouchInput._onCancel;TouchInput._onCancel=function(){__cancels++;return cancel.apply(this,arguments);};`);
        await shot('game');
        const [px, py] = await middle('.rr-touch-dpad'), [ax, ay] = await middle('[data-action="shift"]');
        const held = () => run(`return ['up','down','left','right','shift'].filter(n=>Input.isPressed(n));`);
        const at = () => run('return [$gamePlayer.x,$gamePlayer.y];');
        const from = await at();
        await fingers('touchStart', [1, px, py]); await pause();
        check('a thumb in the middle of the D-pad presses nothing', await held(), []);
        await fingers('touchMove', [1, px + 45, py]); await pause(700);
        check('slid out, it holds a direction', await held(), ['right']);
        const right = await at();
        assert.ok(right[0] > from[0] && right[1] === from[1], `the player walked right: ${from} to ${right}`); console.log('PASS the player walks');
        await fingers('touchMove', [1, px, py]); await fingers('touchMove', [1, px - 45, py]); await pause(100);
        check('across the middle, it holds the other', await held(), ['left']);
        await fingers('touchStart', [1, px - 45, py], [2, ax, ay]); await pause();
        check('two thumbs hold two buttons', await held(), ['left', 'shift']);
        await fingers('touchEnd'); await pause();
        check('lifted, they hold none', await held(), []);
        check('neither was a tap on the map or a cancel', await run('return [__taps,__cancels,SceneManager._scene instanceof Scene_Map,$gameTemp.isDestinationValid()];'), [0, 0, true, false]);
        await fingers('touchStart', [1, px + 45, py]); await fingers('touchStart', [1, px + 45, py], [2, 430, 100]); await pause();
        await fingers('touchEnd'); await pause();
        check('a tap on the map beside a held D-pad is a tap', await run('return [__taps>0,__cancels];'), [true, 0]);
        await run('$gameTemp.clearDestination();'); await pause(400);
        await tap(...await middle('[data-action="menu"]'));
        await driver.waitForScript('return !(SceneManager._scene instanceof Scene_Map) && SceneManager._scene.isStarted();', [], { timeout: 60000 }); console.log('PASS MENU opens the menu');
        // The stock options window: the Demo has an options screen of its own, which sets the same ConfigManager value.
        await run('window.__options=new Window_Options(new Rectangle(0,0,400,400));');
        const switched = [];
        for (let turn = 0; turn < 2; turn++) {
            await run(`__options.changeValue('touchUI',!ConfigManager.touchUI);`); await pause(300);
            switched.push(await run(`return !!document.getElementById('rr-touch-controls');`));
        }
        check('Touch UI in the options takes the controls away and brings them back', switched, [false, true]);
        check('the game reported no error', await run('return __errors;'), []);
        console.log('All touch checks passed. Pictures:', evidence + '-*.png');
    } catch (error) {
        try { await shot('failure'); console.error(await run('return window.SceneManager&&[SceneManager._scene.constructor.name,SceneManager._scene._started,SceneManager.isSceneChanging(),window.__errors];')); } catch {}
        console.error(error);
        process.exitCode = 1;
    } finally {
        await driver.close();
        try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 5, retryDelay: 300 }); } catch {}
    }
})();
