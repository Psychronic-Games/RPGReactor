#!/usr/bin/env node
'use strict';
/**
 * The 3D view after its graphics device is lost (a driver reset, sometimes sleep): a new game on the start map, or a
 * battle with --troop, loses its device and has to draw again, looking as it did. Not part of `npm test`.
 *
 *   node tests/smoke/nw-device-loss.cjs --project=<copy of the Demo> [--out=<dir>] [--nw-root=<dir>]
 *        [--how=gpu|device] [--times=2] [--troop=<id>] [--map=<id>,<x>,<y>] [--away=<ms>] [--editor]
 *
 * --how=gpu ends Chromium's GPU process (Linux), as a driver crash does: WebGL's contexts go with it. Once only: after a
 * second death Chromium offers no WebGPU adapter until the program is started again (a blank page, NW.js 0.122, RTX 5070).
 * --how=device destroys only the WebGPU device. --away=<ms> offers no adapter for that long after each loss.
 * --editor: the 3D map view of the editor instead of the game.
 * On Linux run with RR_NW_ARGS="--enable-unsafe-webgpu --enable-features=Vulkan", on a headless display.
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebDriverClient } = require('./webdriver-client.cjs');

const option = (name, fallback) => { const p = `--${name}=`, a = process.argv.find(v => v.startsWith(p)); return a ? a.slice(p.length) : fallback; };
const repo = path.resolve(__dirname, '..', '..', '..');
const project = option('project', null);
const out = path.resolve(option('out', os.tmpdir()));
const nwRoot = path.resolve(option('nw-root', process.env.NWJS_SDK_ROOT || path.join(repo, 'nwjs-linux')));
const how = option('how', 'gpu'), times = how === 'gpu' ? 1 : Number(option('times', 2)), away = Number(option('away', 0)), troop = Number(option('troop', 0)), place = option('map', null);
const editor = process.argv.includes('--editor');
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

const EDITOR_STATE = `const v = window.reactor.mapEditor3D, W = Reactor3D.WebGPU;
    return { enabled: v.enabled, backend: Reactor3D.rendererBackend(), viewport: v._isWebGPU ? 'webgpu' : v._contextStrategy, lost: W._deviceLost, recovered: W._recoveries,
        why: W._fallbackReason, error: v.lastError, renders: v.renderer && v.renderer.info.frame, camera: v.camera && v.camera.position.toArray().map(n => +n.toFixed(2)),
        canvases: document.querySelectorAll('#map-3d-canvas').length, frame: performance.now(), errors: window.__rrErrors };`;
const GAME_STATE = `const R = window.Reactor3D, W = R && R.WebGPU, vp = R && R.viewport && R.viewport(), s = SceneManager._scene;
    return { scene: s && s.constructor.name, stopped: !!SceneManager._stopped, backend: R && R.rendererBackend(), lost: W && W._deviceLost,
        recovered: W && W._recoveries || 0, viewport: vp ? (vp._webgpu ? 'webgpu' : vp._shared ? 'shared' : 'canvas') : null,
        renders: vp && vp._renderCount, room: !!(s && s._spriteset && s._spriteset._reactorRoom), frame: Graphics.frameCount,
        canvases: document.querySelectorAll('#reactor3dCanvas').length, errors: window.__rrErrors, why: W && W._fallbackReason };`;

const STATE = editor ? EDITOR_STATE : GAME_STATE;

/** This session's GPU process, by its profile folder. */
function gpuProcess(profile) {
    for (const name of fs.readdirSync('/proc')) {
        if (!/^\d+$/.test(name)) continue;
        let line = '';
        try { line = fs.readFileSync(`/proc/${name}/cmdline`, 'utf8'); } catch { continue; }
        if (line.includes('--type=gpu-process') && line.includes(profile)) return Number(name);
    }
    return 0;
}

async function main() {
    if (!project) throw new Error('Give --project=<a copy of the Demo>: a playing game can save into its folder.');
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-device-loss-')), profile = path.join(temp, 'profile');
    const driver = new WebDriverClient(path.join(nwRoot, 'chromedriver'), { env: process.env });
    const shot = async name => { const file = path.join(out, name + '.png'); fs.writeFileSync(file, Buffer.from(await driver.sessionRequest('GET', '/screenshot'), 'base64')); return file; };
    let failed = false;
    try {
        await driver.start();
        await driver.createSession({ browserName: 'chrome', 'goog:loggingPrefs': { browser: 'ALL' }, 'goog:chromeOptions': { args: [`nwapp=${editor ? path.join(repo, 'editor') : path.resolve(project)}`, `user-data-dir=${profile}`,
            'no-first-run', 'disable-backgrounding-occluded-windows', 'disable-renderer-backgrounding', 'disable-background-timer-throttling'] } });
        await driver.setScriptTimeout(120000);
        if (editor) {
            await driver.waitForScript('return !!(window.reactor?.projectController && window.reactor?.databaseManager);', [], { timeout: 60000 });
            const opened = await driver.executeAsync(`const [folder, done] = arguments; (async () => {
                window.__rrErrors = [];
                addEventListener('error', e => __rrErrors.push(String(e.error && e.error.stack || e.message)));
                addEventListener('unhandledrejection', e => __rrErrors.push('rejected: ' + String(e.reason && e.reason.stack || e.reason)));
                const app = window.reactor;
                const c = app.projectController, opened = await app.projectManager.loadProject(folder);
                if (!opened || !c.acquireProjectLock(opened.path)) throw new Error('The project did not open');
                c.currentProject = opened;
                await app.uiManager.showEditorUI();
                await c.populateProjectUI();
                await new Promise(r => setTimeout(r, 1500));
                const on = await app.mapEditor3D.setEnabled(true);
                await new Promise(r => setTimeout(r, 6000));
                done(on);
            })().catch(e => done(String(e.stack)));`, [path.resolve(project)]);
            if (opened !== true) throw new Error(`The 3D view did not open: ${opened}`);
        } else {
        await driver.waitForScript('return !!(window.SceneManager && SceneManager._scene && !(SceneManager._scene instanceof Scene_Boot) && Graphics.width > 0);', [], { timeout: 90000 });
        await driver.executeAsync(`const [troop, place, done] = arguments; (async () => {
            window.__rrErrors = [];
            addEventListener('error', e => __rrErrors.push(String(e.error && e.error.stack || e.message)));
            addEventListener('unhandledrejection', e => __rrErrors.push('rejected: ' + String(e.reason && e.reason.stack || e.reason)));
            SceneManager.isGameActive = () => true;
            DataManager.setupNewGame();
            if (place) { const [m, x, y] = place.split(',').map(Number); $gamePlayer.reserveTransfer(m, x, y, 2, 0); }
            SceneManager.goto(Scene_Map);
            const until = async test => { const t = Date.now(); while (!test() && Date.now() - t < 60000) await new Promise(r => setTimeout(r, 50)); };
            // Settled: the arrival is over and the view has drawn a second of frames since.
            const settled = async () => { await until(() => { const r = SceneManager._scene._spriteset && SceneManager._scene._spriteset._reactor3d; return !(Reactor3D.Arrival && Reactor3D.Arrival.pacing) && !(r && (r.arrival || r.warming)) && Reactor3D.viewport() && Reactor3D.viewport()._renderCount > 0; });
                await new Promise(r => setTimeout(r, 2500)); };
            await until(() => SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive());
            await settled();
            if (troop) { BattleManager.setup(troop, true, true); SceneManager.push(Scene_Battle);
                await until(() => SceneManager._scene instanceof Scene_Battle && SceneManager._scene.isActive()); await settled(); }
            done();
        })().catch(e => done(String(e.stack)));`, [troop, place]);
        }
        const before = await driver.execute(STATE);
        console.log('before', JSON.stringify(before), await shot('0-before'));
        if (before.viewport !== 'webgpu') throw new Error('The view did not start on WebGPU');
        for (let i = 1; i <= times; i++) {
            if (away) await driver.execute('const ask = navigator.gpu.requestAdapter, until = performance.now() + arguments[0]; navigator.gpu.requestAdapter = function() { return performance.now() < until ? Promise.resolve(null) : ask.apply(navigator.gpu, arguments); };', [away]);
            if (how === 'device') await driver.execute('(window.reactor ? window.reactor.mapEditor3D.renderer.backend : Reactor3D.WebGPU._preinit).device.destroy();');
            else { const pid = gpuProcess(profile); if (!pid) throw new Error('No GPU process found'); process.kill(pid, 'SIGKILL'); }
            await delay(700);
            console.log(`loss ${i} +0.7s`, JSON.stringify(await driver.execute(STATE)), await shot(`${i}-early`));
            const mark = await driver.execute(STATE), since = Date.now();
            await driver.waitForScript('return Reactor3D.WebGPU._recoveries >= arguments[0] && !Reactor3D.WebGPU._deviceLost && (window.reactor ? window.reactor.mapEditor3D.enabled : Reactor3D.viewport()._renderCount > arguments[1] + 30);', [i, mark.renders || 0], { timeout: 12000 }).catch(() => {});
            console.log(`loss ${i}: drawing again within ${Date.now() - since + 700} ms`);
            await delay(3000);
            // (The editor draws when something changes: asked to, as by a turn of the camera.)
            const a = await driver.execute(STATE); if (editor) await driver.execute('window.reactor.mapEditor3D.requestRender();'); await delay(500); const b = await driver.execute(STATE);
            console.log(`loss ${i} later`, JSON.stringify(b), await shot(`${i}-after`));
            if (b.lost || b.stopped || !(b.renders > a.renders) || !(b.frame > a.frame) || b.errors.length) failed = true;
        }
        if (editor) { await driver.executeAsync('const done = arguments[0]; window.reactor.mapEditor3D.setEnabled(false).then(() => setTimeout(done, 1500));'); console.log('2D map', await shot('9-flat')); }
        const log = await driver.sessionRequest('POST', '/se/log', { type: 'browser' }).catch(() => []);
        const seen = new Map();
        for (const e of log) { const m = `${e.level} ${String(e.message).slice(0, e.level === 'SEVERE' ? 2600 : 330)}`; seen.set(m, (seen.get(m) || 0) + 1); }
        for (const [m, n] of [...seen].slice(0, 50)) console.log(n > 1 ? `x${n}` : '', m);
    } finally { await driver.close(); fs.rmSync(temp, { recursive: true, force: true }); }
    console.log(failed ? 'FAILED: the 3D view did not come back' : 'ok: the 3D view came back');
    if (failed) process.exitCode = 1;
}
main().catch(error => { console.error(error); process.exitCode = 1; });
