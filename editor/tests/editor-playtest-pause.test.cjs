'use strict';
/**
 * While a playtest window is in front, the editor's map views draw nothing:
 * on an integrated GPU the game and the editor shared it. Clicking back into
 * the editor gives it focus, and both views draw again at once. The 3D view
 * draws its main pass the way the game's viewport does (light volume, light
 * and haze at a quarter size, render scale with the sharpening upscale).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const src = file => fs.readFileSync(path.join(__dirname, '..', 'src', file), 'utf8');

function loadPlaytestManager(document) {
    return vm.runInNewContext(`${src('PlaytestManager.js')}\nPlaytestManager`, { console: { log() {}, warn() {}, error() {} }, document });
}

test('the playtest owns the GPU only while it runs and the editor is not focused', () => {
    let focused = false;
    const PlaytestManager = loadPlaytestManager({ hasFocus: () => focused });
    const manager = new PlaytestManager();
    assert.equal(manager.ownsGpu(), false, 'no playtest');
    manager.playtestProcess = { pid: 1 };
    assert.equal(manager.isRunning(), true);
    assert.equal(manager.ownsGpu(), true, 'the game window in front');
    focused = true;
    assert.equal(manager.ownsGpu(), false, 'clicked back into the editor: it draws again');
    focused = false;
    manager.playtestProcess = null;
    assert.equal(manager.ownsGpu(), false, 'the playtest closed');
});

test('both map views treat a playtest in front as covered, and redraw when uncovered', () => {
    const three = src('MapEditor3D.js');
    assert.match(three, /const playtest = MapEditor3D\.playtestRunning\(\);/);
    assert.match(three, /if \(this\.suspended \|\| MapEditor3D\.coveredByDatabase\(\) \|\| playtest\) \{ this\._covered = true;/);
    assert.match(three, /static playtestRunning\(\) \{\s*return typeof window !== 'undefined' && !!window\.reactor\?\.playtestManager\?\.ownsGpu\?\.\(\);/);
    // Uncovered, whatever changed behind is drawn.
    assert.match(three, /if \(this\._covered\) \{ this\._covered = false; this\.requestRender\(\); \}/);
    const controller = src('ProjectController.js');
    assert.match(controller, /isCovered: \(\) => \(!!databaseViewer\(\)\?\.classList\?\.contains\('active'\) && !databaseViewer\(\)\.classList\.contains\('rr-database-floating'\)\)\s*\|\| !!window\.reactor\?\.playtestManager\?\.ownsGpu\?\.\(\)/);
});

test('the 3D view draws its main pass as the game does: volume, quarter-size light and haze, scaled and enlarged', () => {
    const three = src('MapEditor3D.js');
    assert.match(three, /Reactor3D\.LightVolume\.frame\(this\.renderer, this\.mapScene, this\.currentMap\(\)\)/);
    assert.match(three, /R3\.HalfLight\.begin\(renderer, scene, target\)/);
    assert.match(three, /R3\.HalfHaze\.take\(scene, target, this\.camera\)/);
    assert.match(three, /R3\.SharpUpscale\.draw\(renderer, target, null, target\.width < size\.x \? undefined : 0\)/, 'at full scale, a plain copy');
    assert.match(three, /const scale = Math\.min\(1, Math\.max\(0\.25, R3\.renderScale \|\| 1\)\);/, 'the game\'s own render scale');
    assert.match(three, /this\.renderer\.initRenderTarget\(target\);/);
    // Both main passes go through it; the later passes draw over it on the canvas.
    assert.equal((three.match(/this\.renderMainPass\(scene\);/g) || []).length, 2);
    // A still view keeps drawing while the volume bakes.
    assert.match(three, /return typeof Reactor3D !== 'undefined' && !!Reactor3D\.LightVolume\?\.baking\?\.\(\);/);
});

test('PlaytestManager notifies window and DetachedWindow on playtest and focus transitions', () => {
    const events = [];
    const listeners = {};
    let syncCalls = 0;
    const win = {
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); },
        dispatchEvent(ev) { events.push(ev); },
        CustomEvent: function(type, init) { this.type = type; this.detail = init?.detail; },
        RRDetachedWindow: { syncPlaytest() { syncCalls++; } }
    };
    const doc = {
        _focused: false,
        hasFocus() { return this._focused; },
        addEventListener(type, fn) { (listeners[type] = listeners[type] || []).push(fn); }
    };
    const PlaytestManager = vm.runInNewContext(`${src('PlaytestManager.js')}\nPlaytestManager`, {
        console: { log() {}, warn() {}, error() {} },
        document: doc,
        window: win,
        CustomEvent: win.CustomEvent
    });
    const manager = new PlaytestManager();
    assert.ok(listeners.blur && listeners.focus, 'focus/blur listeners installed');
    manager.playtestProcess = { pid: 42 };
    manager._notifyState();
    assert.equal(events.length, 1);
    assert.equal(events[0].type, 'rr-playtest-state');
    assert.equal(events[0].detail.running, true);
    assert.equal(events[0].detail.ownsGpu, true);
    assert.equal(syncCalls, 1);
    doc._focused = true;
    listeners.focus[0]();
    assert.equal(events.length, 2);
    assert.equal(events[1].detail.ownsGpu, false);
    assert.equal(syncCalls, 2);
});

test('MapRenderScheduler stops PIXI.Ticker.system and PIXI.Ticker.shared while covered and restores them on uncover', () => {
    const appTicker = { started: true, start() { this.started = true; }, stop() { this.started = false; }, add() {}, remove() {} };
    const systemTicker = { started: true, start() { this.started = true; }, stop() { this.started = false; } };
    const sharedTicker = { started: true, start() { this.started = true; }, stop() { this.started = false; } };
    let covered = false;
    const ctx = {
        console: { log() {}, warn() {}, error() {} },
        window: { addEventListener() {}, removeEventListener() {} },
        document: { hidden: false, addEventListener() {}, removeEventListener() {} },
        PIXI: { Ticker: { system: systemTicker, shared: sharedTicker } },
        performance: { now: () => 0 }
    };
    const MapRenderScheduler = vm.runInNewContext(`${src('TilemapManager.js')}\nMapRenderScheduler`, ctx);
    const app = { ticker: appTicker, renderer: { render() {} }, stage: {}, canvas: null };
    const sched = new MapRenderScheduler(app, { isCovered: () => covered });
    sched.install();
    assert.equal(appTicker.started, true);
    assert.equal(systemTicker.started, true);
    assert.equal(sharedTicker.started, true);
    covered = true;
    sched._syncTicker();
    assert.equal(appTicker.started, false, 'app.ticker stopped while covered');
    assert.equal(systemTicker.started, false, 'PIXI.Ticker.system stopped while covered');
    assert.equal(sharedTicker.started, false, 'PIXI.Ticker.shared stopped while covered');
    covered = false;
    sched._syncTicker();
    assert.equal(appTicker.started, true, 'app.ticker resumed on uncover');
    assert.equal(systemTicker.started, true, 'PIXI.Ticker.system resumed on uncover');
    assert.equal(sharedTicker.started, true, 'PIXI.Ticker.shared resumed on uncover');
    covered = true;
    sched._syncTicker();
    sched.destroy();
    assert.equal(systemTicker.started, true, 'PIXI.Ticker.system restored on destroy');
    assert.equal(sharedTicker.started, true, 'PIXI.Ticker.shared restored on destroy');
});

test('editor preview managers, Forge loops, and 3D parking all respect playtest GPU ownership', () => {
    const detached = src('utils/DetachedWindow.js');
    assert.match(detached, /playtestManager\?\.ownsGpu\?\.\(\)/);
    assert.match(detached, /syncPlaytest\b/);
    const lighting = src('LightingManager.js');
    assert.match(lighting, /_tickPaused\(\)/);
    assert.match(lighting, /playtestManager\?\.ownsGpu\?\.\(\)/);
    const three = src('MapEditor3D.js');
    assert.match(three, /if \(paused && MapEditor3D\.PARK_AFTER_MS > 0 && MapEditor3D\.playtestRunning\(\) && !this\._parked && !this\._previewParkTimer\)/);
    assert.match(three, /textureGC\?\.run\?\.\(\)/);
    for (const file of [
        'MediaSurfacePreviewManager.js',
        'MapImageLayersManager.js',
        'DatabaseEditorUI.js',
        'event/EventPageEditor.js',
        'forge/Props/PropBuilder.js',
        'forge/AnimationGenerator/AnimationGenerator.js',
        'forge/EffekseerGenerator/EffekseerGenerator.js'
    ]) {
        assert.match(src(file), /ownsGpu\?\.\(\)/, `${file} checks playtestManager.ownsGpu()`);
    }
});
