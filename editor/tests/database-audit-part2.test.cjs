// Database audit, part two (2026-12-03): the 3D Models page and the User Interfaces page.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(editorRoot, 'src', ...parts), 'utf8');

test('3D Models: a pose\'s keyframes and Repeat survive an undo and a click away and back', () => {
    const page = read('database', 'Database3DEditor.js');
    const snapshot = page.slice(page.indexOf('    _poseSnapshot() {'), page.indexOf('    _rememberPose() {'));
    assert.equal((snapshot.match(/keys: JSON\.parse\(JSON\.stringify\(/g) || []).length, 2, 'taken and put back');
    assert.match(snapshot, /repeat: !!this\._work\.repeat,/);
    assert.match(snapshot, /repeat: !!snapshot\.repeat,/);
});

test('3D Models: Repeat is saved for every motion the card offers it on, and can be unticked', () => {
    const page = read('database', 'Database3DEditor.js');
    assert.match(page, /if \(work\.motion !== 'pose' && !!work\.repeat\n\s*&& \(values\.trigger === 'action' \|\| \(values\.trigger === 'jumping' && work\.motion === 'clip'\)\)\) values\.repeat = true;/);
    assert.match(page, /if \(!values\.repeat\) delete this\.rawAnimations\[this\._editingRule\]\.repeat;/);
    assert.ok(!page.includes("work.trigger === 'jumping' && work.type === 'clip'"), 'the jump clip\'s Repeat row can appear');
});

test('3D Models: an edit lands on the rule it was made on', () => {
    const page = read('database', 'Database3DEditor.js');
    // A library motion switched to the file's own clip, and back.
    assert.match(page, /if \(values\.clip !== undefined\) delete this\.rawAnimations\[this\._editingRule\]\.library;/);
    assert.match(page, /if \(values\.library !== undefined\) delete this\.rawAnimations\[this\._editingRule\]\.clip;/);
    // A library motion put in place of another keeps the card on its own rule.
    const add = page.slice(page.indexOf('    addLibraryMotion(id, trigger) {'));
    assert.match(add.slice(0, 900), /const before = this\.rawAnimations;\n\s*if \(replaced\.length\) \{[\s\S]*?this\._followRuleIndexes\(before\);/);
    // A deleted part takes its pivot and its animations with it.
    const remove = page.slice(page.indexOf('    deletePart() {'), page.indexOf('    enterSelectMode() {'));
    assert.match(remove, /delete this\.customPivots\[removed\.name\];/);
    assert.match(remove, /this\.rawAnimations = before\.filter\(raw => !\(raw && raw\.part === removed\.name\)\);/);
});

const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');

test('User Interfaces, in the game: what a stock screen did that its interface did not', () => {
    const ui = runtime('reactor_ui.js');
    assert.match(ui, /const first = node\.includeAutosave && autosave \? 0 : 1;/, 'the Load list follows the autosave setting');
    assert.match(read('utils', 'StockInterfaces.js'), /includeAutosave: mode === 'load',/);
    assert.match(ui, /ReactorOnline\.onGameStarted\(\);\n\s*ReactorUI\._loadedGame = true;/, 'a load through an interface goes online and fades the map in');
    assert.match(ui, /return loaded \|\| baseNeedsFadeIn\.apply\(this, arguments\);/);
    assert.match(ui, /if \(this\._role === "title" && !ReactorUI\.isPreview\(\) && typeof \$dataSystem !== "undefined" && \$dataSystem && \$dataSystem\.rrSkipTitle\) \{/, 'Skip Title Screen holds on the way back');
    assert.match(ui, /action\.type === "titleContinue" && this\.canFocus\(window\)/, 'a title opens on Continue when there is a save');
    assert.match(ui, /if \(this\._nodeWindows && this\._nodeWindows\.some\(window => this\.canFocus\(window\)\)\) \{\n\s*this\.cancelClose\(\);/, 'Esc on a title does not swap it for the stock one');
    const start = ui.indexOf('    ReactorUI.inCategory = function(item, category) {');
    const inCategory = new Function('DataManager', ui.slice(start, ui.indexOf('\n    };\n', start) + 7).replace('ReactorUI.inCategory =', 'return') )({
        isItem: item => item.kind === 'item', isWeapon: item => item.kind === 'weapon', isArmor: item => item.kind === 'armor'
    });
    assert.equal(inCategory({ kind: 'item', itypeId: 1 }, 'all'), true);
    assert.equal(inCategory({ kind: 'item', itypeId: 3 }, 'all'), false, 'Hidden Item A is not listed under All items');
    assert.equal(inCategory({ kind: 'weapon', itypeId: undefined }, 'all'), true);
});

test('User Interfaces, on the page: missing references, captured commands, window and presentation changes', () => {
    const vm = require('node:vm');
    const page = read('database', 'DatabaseUserInterfaceEditor.js');
    const Editor = vm.runInNewContext(page + '\nDatabaseUserInterfaceEditor;', { console, window: { I18n: null }, globalThis: {} });
    const editor = Object.create(Editor.prototype);
    editor.escapeHTML = text => String(text);
    const html = editor.selectControl('p-x', 14, [[1, 'Title Screen'], [2, 'Main Menu']]);
    assert.match(html, /<option value="14" selected>14 \(Missing\)<\/option><option value="1">Title Screen/);
    assert.ok(!/Missing/.test(editor.selectControl('p-x', 2, [[1, 'A'], [2, 'B']])));
    assert.ok(!/Missing/.test(editor.selectControl('p-x', 0, [[1, 'A']])), 'none chosen is not a missing one');
    assert.equal(Editor.actionForSymbol('newGame').type, 'titleNewGame');
    assert.equal(Editor.actionForSymbol('continue').type, 'titleContinue');
    assert.equal(Editor.actionForSymbol('toTitle').type, 'gameEndToTitle');
    assert.equal(Editor.actionForSymbol('formation').type, 'formation');
    assert.equal(Editor.actionForSymbol('item').scene, 'item');
    assert.match(page, /if \(windowWas !== node\.battleWindow && Array\.isArray\(node\.commands\) && node\.commands\.length\) \{\n\s*node\.commands = \[\];/);
    assert.match(page, /this\.pushUndo\(true\);\n\s*this\.current\.mode = /);
});
