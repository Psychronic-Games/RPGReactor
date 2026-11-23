'use strict';
// Plugins as Steam Workshop items (src/steam/WorkshopPlugins.js): shared one at a time, added to a project turned off.
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

require(path.join(__dirname, '..', 'src', 'utils', 'PluginAnnotations.js'));
const W = require(path.join(__dirname, '..', 'src', 'steam', 'WorkshopPlugins.js'));

const GAME = `/*:
 * @target MZ
 * @plugindesc Shows the time of day.
 * @author Someone
 *
 * @param Speed
 * @type number
 * @default 3
 *
 * @param Label
 * @default Day
 */
/*:ja
 * @plugindesc 時刻
 */
(() => {})();
`;
const EDITOR = `/*:
 * @target ReactorEditor
 * @plugindesc Counts things on the map.
 * @param Mode
 * @default all
 */
ReactorEditor.plugin('Map_Count');
`;

function project(root, name, { reactor = true } = {}) {
    const dir = path.join(root, name);
    fs.mkdirSync(path.join(dir, 'js', 'plugins'), { recursive: true });
    if (reactor) fs.writeFileSync(path.join(dir, 'js', 'reactor_main.js'), '//');
    return dir;
}

function list(file) { return W.readList(file); }

test('a game plugin and an editor plugin go up alone and come back into another project turned off', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-workshop-plugins-'));
    try {
        const from = project(root, 'From');
        fs.writeFileSync(path.join(from, 'js', 'plugins', 'Day_Time.js'), GAME);
        const own = path.join(from, 'js', 'editor-plugins', 'Map_Count');
        fs.mkdirSync(path.join(own, 'img'), { recursive: true });
        fs.writeFileSync(path.join(from, 'js', 'editor-plugins', 'Map_Count.js'), EDITOR);
        fs.writeFileSync(path.join(own, 'icon.svg'), '<svg/>');
        fs.writeFileSync(path.join(own, 'img', 'a.png'), 'png');
        fs.writeFileSync(path.join(own, 'helper.js'), 'evil()');
        fs.writeFileSync(path.join(own, '.secret.txt'), 'x');

        const found = W.listPlugins(from);
        assert.deepEqual(found.map(p => [p.scope, p.name, p.description]), [['game', 'Day_Time', 'Shows the time of day.'], ['editor', 'Map_Count', 'Counts things on the map.']]);
        assert.equal(path.basename(found[1].picture), 'icon.svg');

        const stage = path.join(root, 'stage');
        const game = W.stage(stage, from, found[0]), editor = W.stage(stage, from, found[1]);
        assert.deepEqual(fs.readdirSync(game.contentPath).sort(), ['Day_Time.js', W.MANIFEST].sort());
        assert.deepEqual(JSON.parse(fs.readFileSync(path.join(editor.contentPath, W.MANIFEST), 'utf8')).files, ['icon.svg', 'img/a.png'], 'only its folder\'s pictures and text: no other script, nothing hidden');

        const to = project(root, 'To');
        fs.writeFileSync(path.join(to, 'js', 'reactor_plugins.js'), 'var $plugins =\n[{"name":"Mine","status":true,"description":"","parameters":{}}];\n');
        const readGame = W.readItem(game.contentPath), readEditor = W.readItem(editor.contentPath);
        assert.equal(readGame.kind, 'plugin');
        assert.equal(W.importPlugin(to, readGame).status, 'added');
        assert.equal(W.importPlugin(to, readEditor).status, 'added');

        const gameList = list(path.join(to, 'js', 'reactor_plugins.js'));
        assert.deepEqual(gameList.map(e => [e.name, e.status]), [['Mine', true], ['Day_Time', false]], 'listed after the project\'s own, turned off');
        assert.deepEqual(gameList[1].parameters, { Speed: '3', Label: 'Day' }, 'its parameters at their defaults');
        assert.equal(gameList[1].description, 'Shows the time of day.');
        const editorList = list(path.join(to, 'js', 'reactor_editor_plugins.js'));
        assert.deepEqual(editorList.map(e => [e.name, e.status, e.parameters.Mode]), [['Map_Count', false, 'all']]);
        assert.ok(fs.existsSync(path.join(to, 'js', 'editor-plugins', 'Map_Count', 'img', 'a.png')));
        assert.ok(!fs.existsSync(path.join(to, 'js', 'editor-plugins', 'Map_Count', 'helper.js')));

        // Again as it is: nothing to do. A different plugin of the same name: left alone unless replaced, and then
        // its place and settings in the list are the author's own still.
        assert.equal(W.importPlugin(to, readGame).status, 'same');
        const mine = path.join(to, 'js', 'plugins', 'Day_Time.js');
        fs.writeFileSync(mine, '/*: @plugindesc Mine */');
        const turnedOn = list(path.join(to, 'js', 'reactor_plugins.js'));
        turnedOn[1].status = true;
        fs.writeFileSync(path.join(to, 'js', 'reactor_plugins.js'), 'var $plugins =\n' + JSON.stringify(turnedOn) + ';\n');
        assert.equal(W.importPlugin(to, readGame).status, 'exists');
        assert.equal(fs.readFileSync(mine, 'utf8'), '/*: @plugindesc Mine */');
        assert.equal(W.importPlugin(to, readGame, { replace: true }).status, 'replaced');
        assert.equal(fs.readFileSync(mine, 'utf8'), GAME);
        assert.deepEqual(list(path.join(to, 'js', 'reactor_plugins.js')).map(e => [e.name, e.status]), [['Mine', true], ['Day_Time', true]]);

        // A project on RPG Maker's engine lists it in its own plugins.js.
        const mz = project(root, 'Mz', { reactor: false });
        W.importPlugin(mz, readGame);
        assert.match(fs.readFileSync(path.join(mz, 'js', 'plugins.js'), 'utf8'), /^\/\/ Generated by RPG Maker\./);
        assert.deepEqual(list(path.join(mz, 'js', 'plugins.js')).map(e => e.name), ['Day_Time']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('a subscribed item is a plugin only by its manifest and its names, and brings nothing from outside its folder', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-workshop-plugins-'));
    try {
        const item = path.join(root, 'item');
        fs.mkdirSync(item);
        assert.equal(W.readItem(item), null, 'not a plugin: left for the other readers');
        const write = manifest => fs.writeFileSync(path.join(item, W.MANIFEST), JSON.stringify(Object.assign({ format: W.FORMAT, version: 1, scope: 'editor', name: 'Ok', files: [] }, manifest)));
        fs.writeFileSync(path.join(item, 'Ok.js'), '//');
        write({ name: '../Ok' });
        assert.ok(W.readItem(item) instanceof Error);
        write({ version: 2 });
        assert.match(W.readItem(item).message, /newer/);
        write({ scope: 'server' });
        assert.match(W.readItem(item).message, /newer/);
        fs.mkdirSync(path.join(item, 'Ok'));
        fs.writeFileSync(path.join(item, 'Ok', 'icon.png'), 'png');
        fs.writeFileSync(path.join(item, 'Ok', 'run.js'), 'x');
        fs.writeFileSync(path.join(root, 'outside.png'), 'x');
        write({ files: ['icon.png', 'run.js', '../../outside.png', '.hidden.png', 'icon.png'] });
        assert.deepEqual(W.readItem(item).files.map(f => f.rel), ['icon.png']);
    } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test('the pictures chosen for a project\'s Workshop items stay out of the project when it is shared', () => {
    const projects = require(path.join(__dirname, '..', 'src', 'steam', 'WorkshopProjects.js'));
    assert.equal(projects.excluded('forge/workshop-pictures/plugin_game_Day_Time-1a.jpg'), 'save');
    assert.equal(projects.excluded('forge/character_3d/characters/Hero.json'), '');
});
