'use strict';
// File › Recent Projects: the list itself, the row in the menu, and that every way into a project feeds it.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(editorRoot, file), 'utf8');
const recent = require(path.join(editorRoot, 'src', 'utils', 'RecentProjects.js'));

/** The list works on the global localStorage; each test gets an empty one, and the real global back. */
function withStore(run) {
    const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const kept = new Map();
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true,
        value: { getItem: key => kept.has(key) ? kept.get(key) : null, setItem: (key, value) => kept.set(key, String(value)) } });
    try { run(kept); } finally {
        if (before) Object.defineProperty(globalThis, 'localStorage', before); else delete globalThis.localStorage;
    }
}

test('newest first, one entry for a folder however it is spelled, ten at most', () => withStore(() => {
    recent.add('D:\\Games\\One', 'One');
    recent.add('D:\\Games\\Two', 'Two');
    recent.add('d:/games/one/', 'One, renamed');
    assert.deepEqual(recent.list(), [{ path: 'd:/games/one/', name: 'One, renamed' }, { path: 'D:\\Games\\Two', name: 'Two' }]);
    assert.deepEqual(recent.list('D:/Games/One').map(entry => entry.name), ['Two'], 'the open project is left out');
    recent.add('/home/a/Game');
    recent.add('/home/a/game');
    assert.equal(recent.list().length, 4, 'case tells folders apart off Windows');
    for (let i = 0; i < 15; i++) recent.add(`/p/${i}`, String(i));
    assert.equal(recent.list().length, recent.MAX);
    assert.equal(recent.list()[0].name, '14');
    recent.remove('/p/14');
    assert.equal(recent.list()[0].name, '13');
    recent.clear();
    assert.deepEqual(recent.list(), []);
}));

test('a damaged list reads as an empty one', () => withStore(kept => {
    for (const bad of ['{', '{}', 'null', '[null, 3, {"path": 4}]']) { kept.set(recent.KEY, bad); assert.deepEqual(recent.list(), []); }
}));

test('the File menu has the row, and its list is a menu of its own', () => {
    const html = read('index.html');
    const file = html.slice(html.indexOf('id="submenu-file"'), html.indexOf('id="submenu-recent-projects"'));
    assert.match(file, /data-flyout="recent-projects"[^>]*><span data-i18n-text-source="Recent Projects">/);
    assert.match(html, /<script src="src\/utils\/RecentProjects\.js"><\/script>/);
    assert.match(read('src/web/WebHost.js'), /\[data-flyout="recent-projects"\]/, 'the browser edition has its one project');
});

test('every way into a project ends where the list is written', () => {
    const controller = read('src/ProjectController.js');
    const populate = controller.slice(controller.indexOf('    async populateProjectUI() {'));
    const end = populate.indexOf("'populate:complete'");
    assert.ok(end > 0 && populate.indexOf('RRRecentProjects?.add(') > end, 'only once it has opened');
    const open = controller.slice(controller.indexOf('    async openRecentProject('), controller.indexOf('    async openProjectAtPath('));
    assert.ok(open.indexOf('confirmUnsavedChanges') > 0 && open.indexOf('confirmUnsavedChanges') < open.indexOf('this.openProjectAtPath('), 'unsaved changes are asked about first');
});
