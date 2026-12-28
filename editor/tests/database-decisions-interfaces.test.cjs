// Database audit, part two: the owner's decisions 21 to 26 on the User Interfaces page (2026-12-03).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const read = (...parts) => fs.readFileSync(path.join(editorRoot, ...parts), 'utf8');
const Stock = require('../src/utils/StockInterfaces.js');
const Editor = require('../src/database/DatabaseUserInterfaceEditor.js');
const CallEditor = require('../src/event/commands/CallUserInterfaceEditor.js');

/** One `Owner.name = function(...) { ... };` of a runtime file, as its source. */
function runtimeFunction(source, owner, name) {
    const start = source.indexOf(`    ${owner}.${name} = function(`);
    assert.ok(start >= 0, `${owner}.${name} is in the file`);
    return source.slice(start, source.indexOf('\n    };\n', start) + 7);
}

/** The runtime's Terms resolver and the functions around it, run against stubs of the game's globals. */
function runtimeUI(globals = {}) {
    const source = read('..', 'runtime', 'reactor_ui.js');
    const scenes = source.slice(source.indexOf('    ReactorUI.SCENES = {'), source.indexOf('\n    };\n', source.indexOf('    ReactorUI.SCENES = {')) + 7);
    const code = ['const ReactorUI = {};', scenes,
        "ReactorUI.QUESTS_SHOWN = " + JSON.stringify(/ReactorUI\.QUESTS_SHOWN = '([^']+)';/.exec(source)[1]) + ';',
        ...['sceneClass', 'termText', 'convertPartyCodes', 'upgradeMenuQuests', 'storedMode'].map(name => runtimeFunction(source, 'ReactorUI', name)),
        'ReactorUI;'].join('\n');
    const sandbox = Object.assign({ console }, globals);
    sandbox.window = sandbox;
    return vm.runInNewContext(code, sandbox);
}

/** reactor_quests.js's own rules for the menu command and the log, run against a System file and a quest list. */
function runtimeQuests({ system = {}, quests = [], featureOn = true, visustella = false } = {}) {
    const source = read('..', 'runtime', 'reactor_quests.js');
    // (Inside a function, as in the file: its own Scene_Quest is not the global one, which is the other plugin's once that loads.)
    const code = ['(function() {', 'const ReactorQuests = {};', 'const stockWord = word => word;', 'function Scene_Quest() {}',
        'ReactorQuests.trackerSettings = () => ({});',
        ...['featureOn', 'quests', 'settings', 'menuEnabled', 'logMode', 'logScene'].map(name => runtimeFunction(source, 'ReactorQuests', name)),
        'ReactorQuests.visustellaRunning = () => VISUSTELLA;', 'ReactorQuests.Scene_Quest = Scene_Quest;', 'return ReactorQuests;', '})();'].join('\n');
    const sandbox = { console, $dataSystem: system, $dataReactorQuests: [null, ...quests], VISUSTELLA: visustella,
        ReactorFeatures: { on: () => featureOn }, Scene_Quest: function VisuStellaLog() {} };
    sandbox.window = sandbox;
    return vm.runInNewContext(code, sandbox);
}

/** The page's methods read `window` for their translations: an empty one gives the English. */
function withWindow(run) {
    const before = global.window;
    global.window = {};
    try { return run(); } finally { global.window = before; }
}

const terms = () => ({
    basic: ['Level', 'Lv', 'HP', 'HP', 'MP', 'MP', 'TP', 'TP', 'EXP', 'EXP'],
    commands: ['Fight', 'Escape', 'Attack', 'Guard', 'Bag', 'Skill', 'Equip', 'Status', 'Formation', 'Save', 'Game End', 'Options',
        'Weapon', 'Armor', 'Key Item', 'Equip', 'Optimize', 'Clear', 'New Game', 'Continue', '', 'To Title', 'Back', '', 'Buy', 'Sell'],
    params: ['Max HP', 'Max MP', 'Attack'],
    messages: { obtainExp: '%1 %2 received!' }
});
const fixture = () => ({
    advanced: { screenWidth: 1280, screenHeight: 720, uiAreaWidth: 1280, uiAreaHeight: 720 },
    terms: terms(), menuCommands: [true, true, true, true, true, true], gameTitle: 'Fixture'
});

// ---------------------------------------------------------------------------------------------
// 25: stock interfaces' words follow Terms

test('25: a Terms code is the project\'s word in the game, and nothing when the term is blank', () => {
    const system = { terms: terms() };
    const ui = runtimeUI({ $dataSystem: system });
    assert.equal(ui.convertPartyCodes('\\TERM[command,4]'), 'Bag');
    assert.equal(ui.convertPartyCodes('< \\TERM[command,7]'), '< Status');
    assert.equal(ui.convertPartyCodes('\\TERM[basic,1] {actor.level}'), 'Lv {actor.level}');
    assert.equal(ui.convertPartyCodes('\\TERM[param,2]'), 'Attack');
    assert.equal(ui.convertPartyCodes('\\TERM[message,obtainExp]'), '%1 %2 received!');
    assert.equal(ui.convertPartyCodes('\\term[ command , 22 ]'), 'Back', 'case and spaces do not matter');
    assert.equal(ui.convertPartyCodes('[\\TERM[command,20]]'), '[]', 'a blank term is no text');
    assert.equal(ui.convertPartyCodes('\\TERM[command,99]\\TERM[nothing,1]\\TERM[basic,x]'), '', 'nor is one that is not there');
    assert.equal(ui.convertPartyCodes('\\\\TERM[command,4]'), '\\\\TERM[command,4]', 'an escaped backslash is not a code');
    // Renamed on Terms: the same stored label is the new word.
    system.terms.commands[4] = 'Inventory';
    assert.equal(ui.convertPartyCodes('\\TERM[command,4]'), 'Inventory');
    // The stock windows read these through TextManager, which a plugin may wrap: so does the code.
    const wrapped = runtimeUI({ $dataSystem: system, TextManager: { command: id => 'cmd' + id, basic: id => 'b' + id, param: id => 'p' + id, message: key => 'm:' + key } });
    assert.equal(wrapped.convertPartyCodes('\\TERM[command,4] \\TERM[basic,0] \\TERM[param,1] \\TERM[message,file]'), 'cmd4 b0 p1 m:file');
});

test('25: a label that is only a Terms code is not redrawn every frame', () => {
    const source = read('..', 'runtime', 'reactor_ui.js');
    assert.match(source, /this\._uiDynamicText = !!node\.labelScript \|\| \/\[\\\\\{\\x1b\]\/\.test\(String\(node\.text == null \? "" : node\.text\)\.replace\(\/\\\\TERM\\\[\[\^\\\]\]\*\\\]\/gi, ""\)\);/);
});

test('25: the editor\'s preview shows the same word from the Database\'s System data', () => {
    const system = { terms: terms(), reactorQuests: { commandName: 'Journal' } };
    assert.equal(Editor.resolveTermCodes('\\TERM[command,4]', system), 'Bag');
    assert.equal(Editor.resolveTermCodes('\\TERM[basic,8] {actor.totalExp}', system), 'EXP {actor.totalExp}');
    assert.equal(Editor.resolveTermCodes('\\TERM[param,0] / \\TERM[message,obtainExp]', system), 'Max HP / %1 %2 received!');
    assert.equal(Editor.resolveTermCodes('[\\TERM[command,20]]', system), '[]');
    assert.equal(Editor.resolveTermCodes('\\TERM[command,99]', {}), '');
    assert.equal(Editor.resolveTermCodes('\\\\TERM[command,4] \\C[2]x', system), '\\\\TERM[command,4] \\C[2]x', 'other codes and an escaped backslash are left');
    assert.equal(Editor.resolveTermCodes('\\TERM[quests]', system), 'Journal');
    assert.equal(Editor.resolveTermCodes('\\TERM[quests]', {}), 'Quests');
    // The game and the preview agree on every code the stock records use.
    const ui = runtimeUI({ $dataSystem: system });
    for (const record of Stock.build({ system: Object.assign(fixture(), system) })) {
        for (const node of record.nodes) {
            if (typeof node.text === 'string' && node.text.includes('\\TERM[')) assert.equal(Editor.resolveTermCodes(node.text, system), ui.convertPartyCodes(node.text), node.text);
        }
    }
    // The canvas, the layer list and the properties title all go through the resolver.
    const page = read('src', 'database', 'DatabaseUserInterfaceEditor.js');
    const parse = page.slice(page.indexOf('    parseText(node, scale = 1) {'), page.indexOf('const lines = [];', page.indexOf('    parseText(node, scale = 1) {')));
    assert.match(parse, /text = DatabaseUserInterfaceEditor\.resolveTermCodes\(text, system\);/);
    assert.match(page, /return this\.termsResolved\(node\.text\)\.split\('\\n'\)\[0\]\.slice\(0, 24\);/);
});

test('25: the stock interfaces write their labels as codes', () => {
    const records = Stock.build({ system: fixture() });
    const byKind = Object.fromEntries(records.map(record => [record.stock, record]));
    const labels = kind => byKind[kind].nodes.filter(node => node.type === 'button' || node.type === 'text').map(node => node.text);
    assert.deepEqual(labels('title').slice(-3), ['\\TERM[command,18]', '\\TERM[command,19]', '\\TERM[command,11]']);
    assert.deepEqual(labels('gameEnd'), ['\\TERM[command,21]', '\\TERM[command,22]']);
    assert.deepEqual(labels('status').slice(0, 3), ['< \\TERM[command,7]', '\\TERM[command,7] >', '\\TERM[command,22]']);
    assert.ok(labels('status').includes('\\TERM[basic,0] {actor.level}'));
    assert.ok(labels('status').includes('\\TERM[basic,8] {actor.totalExp}   \\TERM[basic,8] -> {actor.nextRequiredExp}'));
    assert.ok(labels('skill').includes('\\TERM[basic,1] {actor.level}'));
    assert.deepEqual(labels('equip').filter(text => text.startsWith('\\TERM')), ['\\TERM[command,22]', '\\TERM[command,15]', '\\TERM[command,16]', '\\TERM[command,17]']);
    for (const kind of ['save', 'load', 'item', 'skill', 'shop']) assert.ok(labels(kind).includes('\\TERM[command,22]'), kind + ' has Cancel as a code');
    // No word of Terms is left copied into a label the game draws.
    const words = new Set([...terms().commands, ...terms().basic].filter(Boolean));
    for (const record of records) {
        // (The map battle HUDs and Victory are built by their own files and draw the words themselves.)
        if (!['tactical', 'action', 'firstPerson', 'flight', 'victory'].includes(record.stock)) assert.equal(record.termsVersion, 1, record.stock);
        for (const node of record.nodes) {
            if (node.type === 'button' || node.type === 'text') assert.ok(!words.has(node.text), `${record.stock}: "${node.text}" is a copied word`);
        }
    }
    // A list's name is the editor's own label for it (never drawn), so it stays a word.
    assert.equal(byKind.shop.nodes.find(node => node.dataSource === 'shopGoods').name, 'Buy');
});

test('25: a stored stock record takes the codes once, and only where its label is still the Terms word', () => {
    const system = fixture();
    const data = { system };
    const pairs = Stock.termLabels('gameEnd', data);
    assert.deepEqual(pairs, [['button', 'To Title', '\\TERM[command,21]'], ['button', 'Back', '\\TERM[command,22]']]);
    const stored = () => ({ stock: 'gameEnd', nodes: [
        { id: 1, type: 'box', name: 'Commands' },
        { id: 2, type: 'button', parent: 1, text: 'To Title' },
        { id: 3, type: 'button', parent: 1, text: 'Never mind' },
        { id: 4, type: 'text', parent: 1, text: 'Back' },
        { id: 5, type: 'button', parent: 1, text: 'Back', labelScript: 'myLabel()' }] });
    const entry = stored();
    assert.equal(Editor.upgradeStockTerms(entry, pairs), true);
    assert.equal(entry.nodes[1].text, '\\TERM[command,21]', 'still the Terms word: now follows Terms');
    assert.equal(entry.nodes[2].text, 'Never mind', 'the author\'s own wording is kept');
    assert.equal(entry.nodes[3].text, 'Back', 'a text is not the button the word was built on');
    assert.equal(entry.nodes[4].text, 'Back', 'nor is a button with a label of its own');
    assert.equal(entry.termsVersion, 1);
    // Once: a label typed afterwards that happens to be the word is the author's.
    entry.nodes[2].text = 'Back';
    assert.equal(Editor.upgradeStockTerms(entry, pairs), false);
    assert.equal(entry.nodes[2].text, 'Back');
    // A record that is not a stock one is never touched.
    const custom = { nodes: [{ id: 1, type: 'button', text: 'To Title' }] };
    assert.equal(Editor.upgradeStockTerms(custom, pairs), false);
    assert.equal(custom.nodes[0].text, 'To Title');
    // Opening the record on the page is where it happens.
    const page = new Editor({ data: { system, userInterfaces: [null], quests: [null] } }, null, null, null);
    const viewed = page.normalizeInterface(Object.assign(stored(), { id: 3 }));
    assert.equal(viewed.nodes.find(node => node.id === 2).text, '\\TERM[command,21]');
    assert.equal(viewed.nodes.find(node => node.id === 3).text, 'Never mind');
    // Terms renamed since the record was built: the old word cannot be told from the author's, and stays.
    system.terms.commands[21] = 'Quit';
    const late = page.normalizeInterface(Object.assign(stored(), { id: 3 }));
    assert.equal(late.nodes.find(node => node.id === 2).text, 'To Title');
});

// ---------------------------------------------------------------------------------------------
// 21: Quests in the main menu

test('21: Open scene can open the quest log, by the Open Quest Log command\'s rules', () => {
    const ui = runtimeUI({ Scene_Menu: function Scene_Menu() {} });
    assert.equal(ui.SCENES.quest, 'Scene_Quest');
    assert.equal(ui.sceneClass('menu').name, 'Scene_Menu');
    assert.equal(ui.sceneClass('quest'), null, 'no quests file loaded: nothing to open');
    const own = runtimeQuests({ quests: [{ id: 1 }] });
    assert.equal(runtimeUI({ ReactorQuests: own }).sceneClass('quest'), own.Scene_Quest);
    assert.equal(runtimeUI({ ReactorQuests: runtimeQuests({ featureOn: false }) }).sceneClass('quest'), null, 'Reactor\'s quests off: the button buzzes');
    const other = runtimeQuests({ system: { reactorQuests: { log: 'visustella' } }, visustella: true, featureOn: false });
    assert.equal(other.logScene().name, 'VisuStellaLog', 'the other plugin\'s log when it is the game\'s');
    const source = read('..', 'runtime', 'reactor_ui.js');
    assert.match(source, /const sceneClass = ReactorUI\.sceneClass\(action\.scene\);/);
    assert.match(read('src', 'database', 'DatabaseUserInterfaceEditor.js'), /\['title', tt\('Title Screen'\)\], \['quest', tt\('Quest Log'\)\]/);
});

test('21: the Quests button is shown by the stock menu\'s own rule', () => {
    const shown = settings => {
        const ReactorQuests = runtimeQuests(settings);
        return vm.runInNewContext(Stock.QUESTS_SHOWN, { ReactorQuests });
    };
    const quests = [{ id: 1 }];
    assert.equal(shown({ quests }), true);
    assert.equal(shown({ quests: [] }), false, 'nothing to show');
    assert.equal(shown({ quests, system: { reactorQuests: { menuCommand: false } } }), false, '"Show in the main menu" is off');
    assert.equal(shown({ quests, featureOn: false }), false, 'the Quests feature is off');
    assert.equal(shown({ quests, system: { reactorQuests: { log: 'visustella' } }, visustella: true }), false, 'another log is the game\'s');
    assert.equal(vm.runInNewContext(Stock.QUESTS_SHOWN, {}), false, 'a game without the quests file');
    assert.equal(runtimeUI().QUESTS_SHOWN, Stock.QUESTS_SHOWN, 'the game adds the button under the same condition');
    // The editor decides the same from the Database's data.
    const data = { system: fixture(), quests: [null, { id: 1 }] };
    assert.equal(Stock.questsShown(data), true);
    assert.equal(Stock.questsShown({ system: fixture(), quests: [null] }), false);
    assert.equal(Stock.questsShown({ system: Object.assign(fixture(), { reactorQuests: { menuCommand: false } }), quests: data.quests }), false);
    assert.equal(Stock.questsShown({ system: Object.assign(fixture(), { rrFeatures: { quests: false } }), quests: data.quests }), false);
    assert.equal(Stock.questsShown({ system: Object.assign(fixture(), { reactorQuests: { log: 'visustella' } }), quests: data.quests }), false);
    // Its label is the Quests page's command name, read when it is drawn.
    const ui = runtimeUI({ ReactorQuests: runtimeQuests({ quests, system: { reactorQuests: { commandName: 'Journal' } } }) });
    assert.equal(ui.convertPartyCodes(Stock.QUESTS_LABEL), 'Journal');
});

test('21: the stock Main Menu has the Quests button after Formation while the project shows the command', () => {
    const scene = node => (node.action.type === 'scene' ? node.action.scene : node.action.type);
    const menu = Stock.buildOne('menu', { system: fixture(), quests: [null, { id: 1 }] });
    const buttons = menu.nodes.filter(node => node.type === 'button');
    assert.deepEqual(buttons.map(scene), ['item', 'personalSkill', 'personalEquip', 'personalStatus', 'formation', 'quest', 'options', 'save', 'gameEnd']);
    const quest = buttons[5];
    assert.equal(quest.text, '\\TERM[quests]');
    assert.deepEqual([quest.visible.type, quest.visible.script], ['script', Stock.QUESTS_SHOWN]);
    assert.equal(quest.y, buttons[4].y + buttons[4].height);
    assert.equal(buttons[6].y, quest.y + quest.height);
    assert.equal(menu.menuCommandVersion, 3);
    // A project with no quests gets no button, and no empty row: it is added when the project first shows the command.
    const plain = Stock.buildOne('menu', { system: fixture(), quests: [null] });
    assert.ok(!plain.nodes.some(node => node.action && node.action.scene === 'quest'));
    assert.equal(plain.menuCommandVersion, 2);
});

test('21: a stored stock menu gets the button once, the same way in the game and in the editor', () => {
    const ui = runtimeUI();
    const stored = () => ({ stock: 'menu', menuCommandVersion: 2, nodes: [
        { id: 1, type: 'box', name: 'Commands' },
        { id: 2, type: 'button', parent: 1, x: 12, y: 120, height: 36, text: 'Formation', action: { type: 'formation' }, enabled: { type: 'script', script: 'x' } },
        { id: 3, type: 'button', parent: 1, x: 12, y: 156, height: 36, text: 'Options', action: { type: 'scene', scene: 'options' } },
        { id: 4, type: 'button', parent: 1, x: 12, y: 192, height: 36, text: 'Game End', action: { type: 'scene', scene: 'gameEnd' } },
        { id: 5, type: 'image', x: 24, y: 300 }] });
    const plain = value => JSON.parse(JSON.stringify(value));
    const entry = stored();
    const nodes = Editor.upgradeMenuQuests(entry, true);
    assert.deepEqual(plain(ui.upgradeMenuQuests(entry, true)), plain(nodes), 'the game and the editor add the same button');
    assert.deepEqual(nodes.map(node => [node.id, node.y]), [[1, undefined], [2, 120], [6, 156], [3, 192], [4, 228], [5, 300]]);
    const quest = nodes.find(node => node.id === 6);
    assert.deepEqual([quest.name, quest.text, quest.action.scene, quest.enabled.type, quest.visible.script],
        ['Quests', '\\TERM[quests]', 'quest', 'always', Stock.QUESTS_SHOWN]);
    assert.equal(entry.nodes[2].y, 156, 'the stored record is not changed in place');
    // Without Formation it goes before Options.
    const noFormation = stored();
    noFormation.nodes.splice(1, 1);
    assert.deepEqual(Editor.upgradeMenuQuests(noFormation, true).map(node => [node.id, node.y]), [[1, undefined], [6, 156], [3, 192], [4, 228], [5, 300]]);
    assert.deepEqual(plain(ui.upgradeMenuQuests(noFormation, true)), plain(Editor.upgradeMenuQuests(noFormation, true)));
    // Not while the project does not show the command, not twice, not on a menu the author rebuilt, not on another record.
    for (const upgrade of [(e, shown) => Editor.upgradeMenuQuests(e, shown), (e, shown) => ui.upgradeMenuQuests(e, shown)]) {
        assert.equal(upgrade(entry, false), entry.nodes);
        assert.equal(upgrade(Object.assign(stored(), { menuCommandVersion: 3 }), true).length, 5, 'a button the author deleted is not put back');
        const has = stored();
        has.nodes.push({ id: 9, type: 'button', parent: 0, action: { type: 'scene', scene: 'quest' } });
        assert.equal(upgrade(has, true), has.nodes);
        const rebuilt = stored();
        rebuilt.nodes[0].name = 'My panel';
        assert.equal(upgrade(rebuilt, true), rebuilt.nodes);
        assert.equal(upgrade(Object.assign(stored(), { stock: 'status' }), true).length, 5);
    }
    // On the page: version 3 once it has the button, and 2 kept while the project has no quest to show.
    const system = fixture();
    const withQuests = new Editor({ data: { system, userInterfaces: [null], quests: [null, { id: 1 }] } }, null, null, null);
    const viewed = withQuests.normalizeInterface(Object.assign(stored(), { id: 2 }));
    assert.ok(viewed.nodes.some(node => node.action && node.action.scene === 'quest'));
    assert.equal(viewed.menuCommandVersion, 3);
    viewed.nodes = viewed.nodes.filter(node => !(node.action && node.action.scene === 'quest'));
    assert.ok(!withQuests.normalizeInterface(viewed).nodes.some(node => node.action && node.action.scene === 'quest'), 'deleted stays deleted');
    const without = new Editor({ data: { system, userInterfaces: [null], quests: [null] } }, null, null, null);
    const waiting = without.normalizeInterface(Object.assign(stored(), { id: 2 }));
    assert.ok(!waiting.nodes.some(node => node.action && node.action.scene === 'quest'));
    assert.equal(waiting.menuCommandVersion, 2);
});

// ---------------------------------------------------------------------------------------------
// 22: a bound role shows what the game will do

test('22: the page tests a bound role as the game does', () => {
    const source = read('..', 'runtime', 'reactor_ui.js');
    // The game's own test, as it stands (the editor's is written from it).
    assert.match(source, /this\.storedMode\(raw\) === "scene" && roles\.includes\(role\) \? id : 0;/);
    assert.match(source, /return record\.id === id && record\.mode === "battle" \? record : null;/);
    const ui = runtimeUI();
    for (const mode of [undefined, 'scene', 'overlay', 'battle', 'fight', 'tactical', 'action', 'firstPerson', 'flight', 'victory', 'nonsense']) {
        assert.equal(Editor.storedMode({ mode }), ui.storedMode({ mode }), String(mode));
    }
    // A stock record, and one ticked in Use As, qualify.
    assert.equal(Editor.roleTakesEffect({ id: 2, stock: 'menu' }, 'menu'), true);
    assert.equal(Editor.roleTakesEffect({ id: 2, mode: 'scene', roles: ['menu', 'status'] }, 'status'), true);
    // One pasted over a bound record, or made again after the maximum was lowered, carries no role: the game shows its own.
    assert.equal(Editor.roleTakesEffect({ id: 2, mode: 'scene', roles: [] }, 'menu'), false);
    assert.equal(Editor.roleTakesEffect({ id: 2, mode: 'scene', nodes: [] }, 'menu'), false);
    assert.equal(Editor.roleTakesEffect({ id: 2, stock: 'title', roles: ['title'] }, 'menu'), false);
    assert.equal(Editor.roleTakesEffect({ id: 2, mode: 'overlay', roles: ['menu'] }, 'menu'), false);
    assert.equal(Editor.roleTakesEffect(null, 'menu'), false);
    // A HUD is the record presented as that HUD, whatever its roles say.
    assert.equal(Editor.roleTakesEffect({ id: 8, mode: 'battle' }, 'battle'), true);
    assert.equal(Editor.roleTakesEffect({ id: 8, mode: 'fight' }, 'tactical'), true);
    assert.equal(Editor.roleTakesEffect({ id: 8, mode: 'scene', roles: ['battle'] }, 'battle'), false);
});

test('22: a role the game will not honour is not shown as bound, and one click makes it', () => withWindow(() => {
    const system = Object.assign(fixture(), { reactorMenuInterfaceId: 2 });
    const page = new Editor({ data: { system, userInterfaces: [null], quests: [null] }, getSystem: () => system }, null, null, null);
    page.current = page.normalizeInterface({ id: 2, name: 'Pasted', mode: 'scene', nodes: [] });
    assert.deepEqual(page.assignedReplacementRoles(), ['menu']);
    assert.equal(page.ineffectiveRole()[0], 'menu');
    const markup = page.replacementRoleMarkup();
    assert.match(markup, /class="rr-ui-role-value" title="Custom">Custom</, 'the field does not name a role the game ignores');
    assert.match(markup, /aria-selected="true" title="The game still shows its own Main Menu\."\s+data-replacement-role="menu"/, 'the option stays ticked so it can be cleared');
    assert.match(markup, /data-replacement-role="menu"[^>]*>\s*<span class="rr-ui-role-check" aria-hidden="true">!<\/span>/);
    const notice = page.unboundNoticeMarkup();
    assert.match(notice, /The game still shows its own Main Menu\./);
    assert.match(notice, /class="rr-btn-chip rr-ui-adopt-role" data-adopt-role="menu">Use As: Main Menu</);
    assert.equal(page.adoptRole('menu'), true);
    assert.deepEqual(page.current.roles, ['menu']);
    assert.equal(page.ineffectiveRole(), null);
    assert.equal(page.unboundNoticeMarkup(), '');
    assert.match(page.replacementRoleMarkup(), /class="rr-ui-role-value" title="Main Menu">Main Menu</);
    // A presentation that cannot fill the role gets the notice without the button: Presentation is what to change.
    page.current = page.normalizeInterface({ id: 2, name: 'Overlay', mode: 'overlay', nodes: [] });
    assert.match(page.unboundNoticeMarkup(), /The game still shows its own Main Menu\./);
    assert.ok(!page.unboundNoticeMarkup().includes('rr-ui-adopt-role'));
    const source = read('src', 'database', 'DatabaseUserInterfaceEditor.js');
    assert.match(source, /notice\.hidden = !this\.ineffectiveRole\(\) && !this\.unboundStockRole\(\);/);
    assert.match(source, /if \(adopt\) this\.adoptRole\(adopt\.dataset\.adoptRole\);/);
}));

test('22: an interface pasted over a bound number takes that screen\'s role', () => {
    const system = { reactorMenuInterfaceId: 2, reactorStatusInterfaceId: 2, reactorBattleInterfaceId: 2, reactorTitleInterfaceId: 1 };
    const pasted = Editor.carryBoundRoles({ id: 2, mode: 'scene', roles: ['item'], nodes: [] }, system);
    assert.deepEqual(pasted.roles, ['item', 'menu', 'status'], 'the screens System gives the number, not a HUD role');
    assert.equal(Editor.roleTakesEffect(pasted, 'menu'), true);
    assert.deepEqual(Editor.carryBoundRoles({ id: 2, stock: 'title', nodes: [] }, system).roles, ['title', 'menu', 'status']);
    assert.equal(Editor.carryBoundRoles({ id: 2, mode: 'overlay', nodes: [] }, system).roles, undefined, 'an overlay cannot be a screen: the notice says so');
    assert.equal(Editor.carryBoundRoles({ id: 5, mode: 'scene', nodes: [] }, system).roles, undefined, 'a number nothing uses');
    assert.match(read('src', 'DatabaseEditorUI.js'),
        /if \(type === 'userInterfaces' && typeof DatabaseUserInterfaceEditor !== 'undefined'\) DatabaseUserInterfaceEditor\.carryBoundRoles\(pasted, this\.databaseManager\.data\.system\);\n\s*targetArray\[pasted\.id\] = pasted;/);
});

// ---------------------------------------------------------------------------------------------
// 23: controls where the game takes no input

test('23: the note is on every presentation but a full-screen scene, which is where input never arrives', () => {
    for (const mode of ['overlay', 'battle', 'tactical', 'action', 'firstPerson', 'flight', 'victory']) assert.equal(Editor.takesNoInput(mode), true, mode);
    assert.equal(Editor.takesNoInput('scene'), false);
    // Why: each of them is built by createOverlay, whose windows can never take focus, and only a focused window is clicked or keyed.
    const source = read('..', 'runtime', 'reactor_ui.js');
    assert.match(source, /canFocus\(window\) \{ return this\._interactive \? Scene_ReactorUI\.prototype\.canFocus\.call\(this, window\) : false; \},/);
    assert.equal((source.match(/(?:this|ReactorUI)\.createOverlay\(scene, /g) || []).length, 5, 'the Battle, Tactical, Action and First Person, Flight and Victory HUDs');
    assert.match(source, /if \(!this\.canFocus\(window\) \|\| !window\.containsPoint\(TouchInput\.x, TouchInput\.y\)\) continue;/);
    const page = read('src', 'database', 'DatabaseUserInterfaceEditor.js');
    const controls = page.slice(page.indexOf('const noInput = DatabaseUserInterfaceEditor.takesNoInput(this.current.mode);'), page.indexOf('html += this.motionPropertiesMarkup(node);'));
    assert.match(controls, /const noInputNote = noInput \? this\.hintRow\(tt\('A map overlay or a battle HUD only shows: buttons, lists and inputs cannot be used there\.'\)\) : '';/);
    assert.equal((controls.match(/html \+= noInputNote;/g) || []).length, 2, 'under Behavior and under Navigation');
    assert.match(controls, /html \+= unused\(this\.row\(tt\('Action'\)/);
    assert.match(controls, /html \+= unused\(this\.row\(tt\('Sound'\)/);
    assert.match(controls, /html \+= unused\(navigation\);/);
    assert.match(controls, /html \+= this\.row\(tt\('Enabled'\)/, 'Enabled still changes how the node is drawn');
    // Greyed, not removed or disabled: what is stored is kept and read back.
    const row = '<label class="rr-ui-l">Action</label><div class="rr-ui-f"><select class="database-field-value p-action-type"></select></div>';
    assert.equal(Editor.greyedRows(row),
        '<label class="rr-ui-l rr-ui-unused" style="opacity:.5">Action</label><div class="rr-ui-f rr-ui-unused" style="opacity:.5"><select class="database-field-value p-action-type"></select></div>');
    assert.match(page, /if \(this\.selected\(\)\) this\.renderProperties\(\);\n\s*this\.scheduleRender\(\);/, 'changing Presentation updates the note');
});

// ---------------------------------------------------------------------------------------------
// 24: Playtest is an Apply

test('24: the page\'s Playtest says it saves, and Cancel then goes back to what was saved', async () => {
    const page = read('src', 'database', 'DatabaseUserInterfaceEditor.js');
    assert.match(page, /class="rr-button-primary rr-ui-playtest" title="\$\{this\.escapeHTML\(tt\('Saves the project first, with every change made in the Database: Cancel no longer takes them back\.'\)\)\}"/);
    // saveAll retakes the Database's baseline itself while the Database is open.
    assert.match(read('src', 'ProjectController.js'), /if \(databaseEditor && databaseViewer\?\.classList\.contains\('active'\)\) \{\n\s*databaseEditor\.takeDatabaseSnapshot\(true\);/);
    const run = async saveAll => {
        const calls = [];
        const parent = { _snapshotTakes: 1, playtestManager: { playtestInterface: (projectPath, id) => calls.push(['play', id]) },
            takeDatabaseSnapshot(force) { this._snapshotTakes++; calls.push(['baseline', force]); } };
        const editor = new Editor({ data: { system: {} }, saveAllData: async () => { calls.push(['saveAllData']); return true; } }, null, null, parent);
        editor.project = () => ({ path: '/project' });
        editor.current = { id: 7 };
        const before = global.window;
        global.window = saveAll ? { reactor: { projectController: { saveAll: () => saveAll(parent, calls) } } } : {};
        try { await editor.playtest(); } finally { global.window = before; }
        return calls;
    };
    // The usual way: saveAll took the baseline, and it is not taken twice.
    assert.deepEqual(await run(async (parent, calls) => { calls.push(['saveAll']); parent.takeDatabaseSnapshot(true); return true; }),
        [['saveAll'], ['baseline', true], ['play', 7]]);
    // A save that did not: the page takes it.
    assert.deepEqual(await run(async (parent, calls) => { calls.push(['saveAll']); return true; }), [['saveAll'], ['baseline', true], ['play', 7]]);
    assert.deepEqual(await run(null), [['saveAllData'], ['baseline', true], ['play', 7]]);
    // A save that failed: no playtest, and the baseline stays.
    assert.deepEqual(await run(async (parent, calls) => { calls.push(['saveAll']); return false; }), [['saveAll']]);
});

// ---------------------------------------------------------------------------------------------
// 26: what a call can open

test('26: the call lists offer full-screen scenes and map overlays, and keep a stored other record', () => withWindow(() => {
    const list = [null,
        { id: 1, name: 'Title Screen' }, { id: 2, name: 'Shop HUD', mode: 'overlay' }, { id: 3, name: 'Battle', mode: 'battle' },
        { id: 4, name: 'Victory', mode: 'victory' }, { id: 5, name: 'Old tactical', mode: 'fight' }, { id: 6, name: 'Action', mode: 'action' },
        { id: 7, name: 'First Person', mode: 'firstPerson' }, { id: 8, name: 'Flight', mode: 'flight' }, { id: 9, name: 'Tactical', mode: 'tactical' },
        { id: 10, name: '', mode: 'scene' }];
    const offered = [['1', '0001: Title Screen'], ['2', '0002: Shop HUD'], ['10', '0010']];
    // The game opens an overlay over the map and anything else as a scene: only these two are screens.
    assert.match(read('..', 'runtime', 'reactor_ui.js'), /if \(this\.storedMode\(raw\) === "overlay"\) \{\n\s*const scene = SceneManager\._scene;/);
    for (const entry of list.filter(Boolean)) assert.equal(Editor.isCallable(entry), CallEditor.isCallable(entry), entry.name);
    // The event command.
    assert.deepEqual(CallEditor.options(list, ''), offered);
    assert.deepEqual(CallEditor.options(list, '2'), offered);
    assert.deepEqual(CallEditor.options(list, '4'), [['4', '(0004: Victory)'], ...offered], 'a stored Victory record stays, in brackets');
    assert.deepEqual(CallEditor.options(list, '77'), [['77', '0077: (Missing)'], ...offered], 'a deleted one stays as Missing');
    const editor = new CallEditor({ getUserInterfaces: () => list.filter(Boolean) });
    assert.deepEqual(editor.interfaces('3')[0], ['3', '(0003: Battle)']);
    assert.match(read('src', 'event', 'commands', 'CallUserInterfaceEditor.js'), /const options = this\.interfaces\(current\);/);
    // A button's "Call another interface".
    assert.deepEqual(Editor.callOptions(list, 0), offered);
    assert.deepEqual(Editor.callOptions(list, 10), offered);
    assert.deepEqual(Editor.callOptions(list, 3), [['3', '(0003: Battle)'], ...offered]);
    assert.deepEqual(Editor.callOptions(list, 77, '(Missing)'), [['77', '0077: (Missing)'], ...offered]);
    const page = new Editor({ data: { system: {} }, getUserInterfaces: () => list.filter(Boolean), getCommonEvents: () => [] }, null, null, null);
    page.current = { id: 1, nodes: [] };
    const options = action => {
        const markup = page.actionMarkup('p-action', Object.assign(Editor.defaultAction(action.type), action));
        const select = /<select class="database-field-value p-action-interface">(.*?)<\/select>/s.exec(markup)[1];
        return [...select.matchAll(/<option value="(\d+)"( selected)?>([^<]*)</g)].map(match => [match[1], match[3], !!match[2]]);
    };
    assert.deepEqual(options({ type: 'callInterface', id: 2 }), [['1', '0001: Title Screen', false], ['2', '0002: Shop HUD', true], ['10', '0010', false]]);
    assert.deepEqual(options({ type: 'callInterface', id: 8 })[0], ['8', '(0008: Flight)', true], 'opening the properties changes nothing');
}));

test('a new Image fits its picture inside its box; a larger picture picked for one at Actual size is fitted', () => {
    // (Owner, 2026-12-06: a 512-pixel Discord logo in a 96-pixel image showed only its top-left corner.)
    assert.equal(Editor.defaultNode('image', 1).fit, 'contain', 'Fit inside');
    const source = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'src', 'database', 'DatabaseUserInterfaceEditor.js'), 'utf8');
    assert.match(source, /if \(picture\.naturalWidth > node\.width \|\| picture\.naturalHeight > node\.height\) \{\s*node\.fit = 'contain';/);
});
