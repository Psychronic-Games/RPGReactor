'use strict';
// Steam Cloud: the editor's settings follow the player between computers (src/steam/SteamCloudSettings.js,
// RRSteam.cloud in src/steam/SteamBridge.js), loaded before the theme, language and Options read them.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const Cloud = require('../src/steam/SteamCloudSettings.js');
const Steam = require('../src/steam/SteamBridge.js');

function storage(values = {}) {
    const map = new Map(Object.entries(values));
    return {
        get length() { return map.size; },
        key(i) { return [...map.keys()][i] ?? null; },
        getItem(key) { return map.has(key) ? map.get(key) : null; },
        setItem(key, value) { map.set(key, String(value)); },
        removeItem(key) { map.delete(key); },
        map
    };
}

function steamCloud(files = {}, enabled = true) {
    const store = new Map(Object.entries(files));
    return { enabled: () => enabled, read: name => store.has(name) ? store.get(name) : null, write(name, text) { store.set(name, text); return true; }, store };
}

const options = JSON.stringify({ theme: 'ocean-dark', language: 'ja', map3DView: true, databaseListLabels: 'gameFirst' });

test('only settings go up: no paths, driver records, clipboard, or the 3D view switch', () => {
    const local = storage({
        'rr-settings': options, 'rr-build-draw': 'line', 'rr-random-parts:hair': '["a"]', 'rr.mapPicker.view': 'flat',
        lastProjectPath: 'C:\\Games\\Mine', rrLegacyImportParent: '/home/me', rrMap3DStrategy: 'x', 'rr.editorBackend': 'vulkan',
        'rpg-reactor.clipboard': '{}', 'rpg-reactor.animPreview.bb1': 'Grassland'
    });
    const values = Cloud.snapshot(local);
    assert.deepEqual(Object.keys(values), ['rr-build-draw', 'rr-random-parts:hair', 'rr-settings', 'rr.mapPicker.view']);
    assert.deepEqual(JSON.parse(values['rr-settings']), { theme: 'ocean-dark', language: 'ja', databaseListLabels: 'gameFirst' });
});

test('the first computer sends its settings; unchanged settings are not sent again', () => {
    const local = storage({ 'rr-settings': options }), cloud = steamCloud();
    const link = Cloud.create(local, cloud, () => 111);
    assert.equal(link.pull(), 'sent');
    const file = JSON.parse(cloud.store.get(Cloud.FILE));
    assert.equal(file.format, Cloud.FORMAT);
    assert.equal(file.savedAt, 111);
    assert.equal(local.getItem(Cloud.STAMP_KEY), '111');
    assert.equal(link.push(), 'same');
    local.setItem('rr-build-diagonal', 'stepped');
    assert.equal(link.push(), 'sent');
});

test('another computer\'s newer copy replaces these settings, keeping this computer\'s own fields', () => {
    const cloud = steamCloud();
    Cloud.create(storage({ 'rr-settings': options, 'rr-build-draw': 'rect' }), cloud, () => 500).pull();
    const here = storage({ 'rr-settings': JSON.stringify({ theme: 'dark', language: 'en', map3DView: false }), 'rr-build-draw': 'brush' });
    assert.equal(Cloud.create(here, cloud, () => 900).pull(), 'taken');
    assert.deepEqual(JSON.parse(here.getItem('rr-settings')), { theme: 'ocean-dark', language: 'ja', databaseListLabels: 'gameFirst', map3DView: false });
    assert.equal(here.getItem('rr-build-draw'), 'rect');
    assert.equal(here.getItem(Cloud.STAMP_KEY), '500');
    // Started again with nothing changed anywhere: nothing is taken or sent.
    assert.equal(Cloud.create(here, cloud, () => 950).pull(), 'same');
});

test('this computer\'s own last copy is not taken back; its later changes go up', () => {
    const local = storage({ 'rr-settings': options }), cloud = steamCloud();
    Cloud.create(local, cloud, () => 10).pull();
    local.setItem('rr-build-erase-draw', 'line');
    assert.equal(Cloud.create(local, cloud, () => 20).pull(), 'sent');
    assert.equal(JSON.parse(cloud.store.get(Cloud.FILE)).values['rr-build-erase-draw'], 'line');
});

test('Steam Cloud off, or a file that is not ours: nothing is taken', () => {
    const local = storage({ 'rr-settings': options });
    assert.equal(Cloud.create(local, steamCloud({}, false)).pull(), 'off');
    const cloud = steamCloud({ [Cloud.FILE]: '{"values":{"rr-settings":"{}"}}' });
    assert.equal(Cloud.create(local, cloud, () => 5).pull(), 'sent');
    assert.equal(JSON.parse(local.getItem('rr-settings')).theme, 'ocean-dark');
});

test('without Steam (tests, the web editor) the bridge\'s cloud is off and start does nothing', () => {
    assert.equal(Steam.cloud.enabled(), false);
    assert.equal(Steam.cloud.read(Cloud.FILE), null);
    assert.equal(Cloud.start(), null);
});

test('the editor loads it before ThemeColors, I18nManager and OptionsManager', () => {
    const html = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    const at = file => { const i = html.indexOf(`<script src="src/${file}"></script>`); assert.ok(i >= 0, file); return i; };
    assert.ok(at('steam/SteamBridge.js') < at('steam/SteamCloudSettings.js'));
    for (const later of ['utils/ThemeColors.js', 'I18nManager.js', 'OptionsManager.js']) assert.ok(at('steam/SteamCloudSettings.js') < at(later), later);
});
