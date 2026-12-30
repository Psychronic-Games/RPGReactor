#!/usr/bin/env node
'use strict';
/**
 * The real editor's window through maximize and full screen, on a made-up map: the graphics process must live
 * through it. When it does not, the map turns white and the tileset palette empties until the editor restarts.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { WebDriverClient } = require('./webdriver-client.cjs');

const editorRoot = path.resolve(__dirname, '..', '..');
const option = name => process.argv.find(argument => argument.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const sdkRoot = path.resolve(option('nw-root') || process.env.NWJS_SDK_ROOT || path.join(editorRoot, '..', 'nwjs-linux'));
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-full-screen-'));
const driver = new WebDriverClient(path.join(sdkRoot, 'chromedriver'));

(async () => {
    try {
        await driver.start();
        await driver.createSession({ browserName: 'chrome', 'goog:chromeOptions': { args: [`nwapp=${editorRoot}`, `user-data-dir=${path.join(temp, 'profile')}`, 'no-first-run'] } });
        await driver.setScriptTimeout(60000);
        await driver.waitForScript('return !!window.reactor?.projectController && getComputedStyle(document.getElementById("splash-screen")).display === "none";', [], { timeout: 90000 });
        // A canvas of its own: every canvas of the window goes with the graphics process.
        await driver.execute(`const canvas=document.createElement('canvas');canvas.style.cssText='position:fixed;inset:0;width:100%;height:100%;z-index:99999';
            document.body.append(canvas);const gl=window.__gl=canvas.getContext('webgl2');window.__lost=0;canvas.addEventListener('webglcontextlost',()=>{window.__lost++;});
            (function draw(){gl.clearColor(0,0.5,0,1);gl.clear(gl.COLOR_BUFFER_BIT);requestAnimationFrame(draw);})();`);
        const steps = [['maximize', 'maximize()'], ['full screen', 'toggleFullscreen()'], ['back to a window', 'toggleFullscreen()'], ['full screen again', 'toggleFullscreen()']];
        for (const [name, call] of steps) {
            await driver.execute(`nw.Window.get().${call};`);
            await new Promise(resolve => setTimeout(resolve, 1500));
            assert.deepEqual(await driver.execute('return [window.__lost, window.__gl.isContextLost()];'), [0, false], `${name}: the graphics context is kept`);
            console.log('PASS', name);
        }
    } finally {
        await driver.close();
        // Windows lets go of the profile a moment after the browser is gone.
        try { fs.rmSync(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); } catch (error) { console.warn('Left behind:', temp); }
    }
})().catch(error => { console.error(error); process.exitCode = 1; });
