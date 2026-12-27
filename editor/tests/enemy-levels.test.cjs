/**
 * Enemy Levels: the Level box on the Enemies page (rrLevel), and the loaded
 * enemy carrying it as the <Level: x> note tag that VisuStella's plugins read.
 * Off by default, and an empty box leaves an enemy as it was.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const { fightWorld } = require('./helpers/fight-world.cjs');
const Features = require('../src/ReactorFeatures.js');
const featuresSource = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_features.js'), 'utf8');

/** A world whose database has just been read: enemy 1 is `enemy` over the stock one. */
function world(enemy, { on = true, before = null } = {}) {
    const w = fightWorld({ prepare: ctx => vm.runInContext(featuresSource, ctx) });
    w.$dataSystem.rrFeatures = on ? { enemyLevels: true } : {};
    Object.assign(w.$dataEnemies[1], { note: '', meta: {} }, enemy);
    if (before) before(w);
    w.DataManager._leveledEnemies = null;
    w.DataManager.bridgeEnemyLevels();
    w.enemy = new w.Game_Enemy(1, 0, 0);
    return w;
}
/** How VisuStella's Core Engine finds an enemy's level (its first match counts, one space after the colon). */
const coreEngineLevel = note => { const match = /<LEVEL:[ ](\d+)>/i.exec(note); return match ? Number(match[1]) : 1; };

test('the feature is registered, off by default, and no VisuStella plugin is offered as its replacement', () => {
    const record = Features.get('enemyLevels');
    assert.equal(record.default, false);
    const visu = ['VisuMZ_0_CoreEngine', 'VisuMZ_3_EnemyLevels'].map(name => ({ name, status: true }));
    assert.deepEqual(Features.providers('enemyLevels', visu), []);
});

test('the levels are in place when the database reports itself loaded, before a plugin reads the notes', () => {
    const w = world({ rrLevel: 42 }, { before: ctx => {
        ctx.DataManager._databaseFiles = [];
        ctx.DataManager.checkError = () => {};
    } });
    w.DataManager._leveledEnemies = null;
    w.$dataEnemies[1].note = 'x';
    assert.equal(w.DataManager.isDatabaseLoaded(), true);
    assert.equal(w.$dataEnemies[1].note, '<Level: 42>\nx');
});

test('off, or with an empty box, an enemy is exactly what the file says', () => {
    for (const [enemy, options] of [[{ rrLevel: 42, note: '<Level: 5>' }, { on: false }], [{ note: '<Level: 5>' }], [{ rrLevel: 0, note: 'a' }], [{ rrLevel: 'x' }]]) {
        let file;
        const w = world(enemy, Object.assign({ before: ctx => { file = JSON.stringify(ctx.$dataEnemies); } }, options));
        assert.equal(JSON.stringify(w.$dataEnemies), file);
        assert.equal(w.enemy.level, undefined);
    }
    assert.equal('level' in world({ rrLevel: 42 }, { on: false }).enemy, false);
});

test('a filled box is read by formulas without any plugin', () => {
    const w = world({ rrLevel: 42 });
    assert.equal(w.enemy.level, 42);
    assert.equal(vm.runInContext('(b => b.level * 2)', w)(w.enemy), 84);
    w.enemy.level = 7;
    assert.equal(w.enemy.level, 7, 'a plugin may set one enemy');
    assert.equal(new w.Game_Enemy(1, 0, 0).level, 42);
});

test('the note tag goes first, once per loaded list, so the box wins over a level in the note', () => {
    for (const note of ['', 'text', '<Level: 5>', '<level: 5>\nmore', '<Level: 5 to 9>', '<Level: Highest Party Level>']) {
        const w = world({ rrLevel: 42, note });
        assert.equal(coreEngineLevel(w.$dataEnemies[1].note), 42);
        assert.equal(w.$dataEnemies[1].note, '<Level: 42>' + (note ? '\n' + note : ''), 'the rest of the note is kept');
        assert.equal(Number(w.$dataEnemies[1].meta.Level), 42);
        const once = w.$dataEnemies[1].note;
        w.DataManager.bridgeEnemyLevels();
        assert.equal(w.$dataEnemies[1].note, once);
    }
});

test("a plugin that gives enemies a level keeps its own way of reading it", () => {
    const w = world({ rrLevel: 42 }, { before: ctx => vm.runInContext(`
        Object.defineProperty(Game_Enemy.prototype, "level", { get() { return this.getLevel(); }, configurable: true });
        Game_Enemy.prototype.getLevel = function() { return this.enemy().level + 1; };`, ctx) });
    assert.equal(w.enemy.level, 43);
});

test('Enemies page: the box shows only with the feature on, stores a whole number or nothing, and shows the note level when empty', () => {
    const ctx = { console, window: { ReactorFeatures: Features, I18n: null }, document: {} };
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(repoRoot, 'editor/src/database/DatabaseEnemyEditor.js'), 'utf8') + '\nthis.Editor = DatabaseEnemyEditor;', ctx);
    const editor = Object.create(ctx.Editor.prototype), enemy = { id: 1, rrLevel: 40, note: '' };
    let system = {};
    editor.databaseManager = { getSystem: () => system, getEnemy: () => enemy, updateEnemy() {} };
    editor.escapeHTML = String;
    assert.equal(editor.levelHTML(enemy), '');
    system = { rrFeatures: { enemyLevels: true } };
    assert.match(editor.levelHTML(enemy), /value="40"[^>]*data-field="rrLevel"/);
    for (const [typed, stored] of [['75', 75], ['99999', 9999], ['12.7', 12], ['0', undefined], ['-4', undefined], ['', undefined]]) {
        editor.updateEnemyField(1, 'rrLevel', typed);
        assert.equal(enemy.rrLevel, stored);
    }
    assert.equal('rrLevel' in enemy, false, 'empty leaves nothing in the data');
    for (const [note, shown] of [['', ''], ['a\n<Level: 30>', '30'], ['<Level: 5 to 9>', '5 to 9'], ['<Level:30>', '']]) {
        enemy.note = note;
        assert.ok(editor.levelHTML(enemy).includes(`value="" `) && editor.levelHTML(enemy).includes(`placeholder="${shown}"`), note);
    }
});
