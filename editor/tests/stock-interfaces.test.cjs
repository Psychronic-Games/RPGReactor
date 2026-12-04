'use strict';
// Baseline interface records for a project's stock scenes.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

const root = path.resolve(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(root, rel), 'utf8');
const Stock = require('../src/utils/StockInterfaces.js');
// Tests own their authoring input; the Demo is an editable project.
const fixtureSystem = {
    advanced: { screenWidth: 1280, screenHeight: 720, uiAreaWidth: 1280, uiAreaHeight: 720 },
    terms: { commands: [] }, menuCommands: [true, true, true, true, true, true],
    title1Name: 'FixtureTitle', title2Name: 'FixtureFrame', gameTitle: 'Fixture RPG',
    optDrawTitle: false
};

test('build preserves stable ids and appends later screens deterministically', () => {
    const records = Stock.build({ system: fixtureSystem });
    assert.deepStrictEqual(records.map(r => [r.id, r.name, r.stock]), [
        [1, 'Title Screen', 'title'], [2, 'Main Menu', 'menu'], [3, 'Game End', 'gameEnd'], [4, 'Status', 'status'],
        [5, 'Options', 'options'], [6, 'Save', 'save'], [7, 'Load', 'load'],
        [8, 'Items', 'item'], [9, 'Skills', 'skill'], [10, 'Equipment', 'equip'], [11, 'Shop', 'shop'], [12, 'Name Input', 'name'], [13, 'Battle', 'battle'],
        [14, 'Tactical Battle', 'tactical'], [15, 'Action Battle', 'action'], [16, 'First Person Battle', 'firstPerson'],
        [17, 'Victory', 'victory'], [18, 'Flight HUD', 'flight']
    ]);
    const [title, menu, gameEnd, status] = records;
    const box = record => record.nodes.find(n => n.type === 'box' && n.name === 'Commands');
    // 1280x720 with a 1280x720 UI area: title command 240x132 at ((1280-240)/2, 720-132-96)
    assert.deepStrictEqual([box(title).x, box(title).y, box(title).width, box(title).height], [520, 492, 240, 132]);
    // Main menu: commands on the right above a one-line gold window, party area on the left
    assert.deepStrictEqual([box(menu).x, box(menu).y, box(menu).width, box(menu).height], [1040, 52, 240, 668 - 60]);
    const gold = menu.nodes.find(n => n.name === 'Gold' && n.type === 'box');
    assert.deepStrictEqual([gold.x, gold.y, gold.width, gold.height], [1040, 660, 240, 60]);
    const party = menu.nodes.find(n => n.type === 'list' && n.rowLayout === 'actorPanel');
    assert.deepStrictEqual([party.x, party.y, party.width, party.height], [0, 52, 1040, 668]);
    assert.deepStrictEqual([box(gameEnd).x, box(gameEnd).y, box(gameEnd).width, box(gameEnd).height], [520, 312, 240, 96]);
    assert.strictEqual(status.nodes.find(node => node.name === 'Actor summary').y, 52);
});

test('unequal screen and UI-area dimensions stay in physical pixels with the stock 8px margin', () => {
    const system = JSON.parse(JSON.stringify(fixtureSystem));
    system.advanced.screenWidth = 1280;
    system.advanced.screenHeight = 720;
    system.advanced.uiAreaWidth = 1264;
    system.advanced.uiAreaHeight = 704;
    const [title, menu] = Stock.build({ system });
    const commands = record => record.nodes.find(node => node.type === 'box' && node.name === 'Commands');
    assert.deepStrictEqual([title.coordinateSpace, commands(title).x, commands(title).y], ['screen', 520, 484]);
    assert.deepStrictEqual([commands(menu).x, commands(menu).y, commands(menu).width], [1032, 60, 240]);
    const party = menu.nodes.find(node => node.rowLayout === 'actorPanel');
    assert.deepStrictEqual([party.x, party.y, party.width, party.height], [8, 60, 1024, 652]);
    assert.strictEqual(commands(menu).x + commands(menu).width, 1272, 'the UI area ends 8px before the physical right edge');
});

test('buttons carry the project terms and the stock command actions', () => {
    const system = JSON.parse(JSON.stringify(fixtureSystem));
    system.terms.commands[4] = 'Inventory';
    system.menuCommands = [true, false, true, true, true, true];
    const [title, menu, gameEnd] = Stock.build({ system });
    const buttons = record => record.nodes.filter(n => n.type === 'button');
    // Labels are Terms codes (the game and the preview resolve them when they draw), not words copied once.
    const code = n => '\\TERM[command,' + n + ']';
    const Editor = require('../src/database/DatabaseUserInterfaceEditor.js');
    assert.deepStrictEqual(buttons(menu).map(b => b.text), [4, 6, 7, 8, 11, 9, 10].map(code));
    assert.strictEqual(Editor.resolveTermCodes(buttons(menu)[0].text, system), 'Inventory');
    assert.deepStrictEqual(buttons(menu).map(b => b.action.type === 'scene' ? b.action.scene : b.action.type), ['item', 'personalEquip', 'personalStatus', 'formation', 'options', 'save', 'gameEnd']);
    assert.strictEqual(buttons(menu).find(b => b.text === code(4)).enabled.script, '$gameParty.exists()');
    assert.strictEqual(buttons(menu).find(b => b.text === code(8)).enabled.script, '$gameParty.size() > 1 && $gameSystem.isFormationEnabled()');
    assert.strictEqual(buttons(menu).find(b => b.text === code(9)).enabled.script, '!DataManager.isEventTest() && $gameSystem.isSaveEnabled()');
    assert.strictEqual(menu.firstFocus, buttons(menu)[0].id);
    for (const button of buttons(menu)) assert.strictEqual(button.parent, menu.nodes.find(n => n.name === 'Commands').id);
    const [newGame, cont, options] = buttons(title);
    assert.strictEqual(newGame.action.type, 'titleNewGame');
    assert.deepStrictEqual([cont.action.type, cont.enabled.type, cont.enabled.script], ['titleContinue', 'saveExists', '']);
    assert.strictEqual(options.action.type, 'titleOptions');
    assert.strictEqual(title.background, 'none');
    assert.deepStrictEqual(title.nodes.filter(node => node.type === 'image').map(node => [node.source, node.file]),
        [['title1', system.title1Name], ['title2', system.title2Name]].filter(([, file]) => file), 'the bindable title baseline carries the project title art');
    assert.strictEqual(title.cancel.type, 'none');
    assert.strictEqual(title.firstFocus, newGame.id, 'title focus follows the generated New Game id after optional art/title nodes');
    assert.deepStrictEqual(buttons(gameEnd).map(b => [b.text, b.action.type]), [[code(21), 'gameEndToTitle'], [code(22), 'close']]);
});

test('Title baseline follows optDrawTitle and the stock 48px title draw baseline', () => {
    const system = JSON.parse(JSON.stringify(fixtureSystem));
    system.optDrawTitle = true;
    const title = Stock.build({ system })[0];
    const gameTitle = title.nodes.find(node => node.name === 'Game title');
    assert.deepStrictEqual([gameTitle.x, gameTitle.y, gameTitle.width, gameTitle.height, gameTitle.fontSize], [20, 163, 1240, 0, 72]);
    system.optDrawTitle = false;
    const hidden = Stock.build({ system })[0];
    assert.strictEqual(hidden.nodes.some(node => node.name === 'Game title'), false);
    assert.strictEqual(hidden.firstFocus, hidden.nodes.find(node => node.type === 'button' && node.text === '\\TERM[command,18]').id);
});

test('the Main Menu selects actors directly in a portrait-and-stats panel', () => {
    const [, menu] = Stock.build({ system: fixtureSystem });
    const party = menu.nodes.find(node => node.type === 'list' && node.dataSource === 'party');
    assert.deepStrictEqual([party.contextName, party.rowLayout, party.action.type], ['selectedActor', 'actorPanel', 'none']);
    assert.deepStrictEqual(party.actorFields, ['portrait','name','class','level','hp','mp','exp','states']);
    assert.ok(party.rowHeight >= party.portraitSize);
    assert.equal(menu.nodes.filter(node => node.dataSource === 'party').length, 1);
    for (const type of ['personalSkill', 'personalEquip', 'personalStatus']) {
        const button = menu.nodes.find(node => node.type === 'button' && node.action.type === type);
        assert.strictEqual(button.action.contextName, 'selectedActor');
        assert.strictEqual(button.enabled.script, '$gameParty.exists()');
    }
    const item = menu.nodes.find(node => node.action?.scene === 'item');
    assert.equal(item.action.chooseActor, true);
    assert.equal(item.action.contextName, 'selectedActor');
});

test('Status is a read-only menu-actor baseline with complete actor data and paging', () => {
    const status = Stock.build({ system: fixtureSystem })[3];
    const actorNodes = status.nodes.filter(node => node.actorSource === 'menuActor');
    assert.ok(actorNodes.some(node => node.type === 'image' && node.source === 'partyFace'));
    const text = actorNodes.filter(node => node.type === 'text').map(node => node.text).join('\n');
    for (const token of ['{actor.name}', '{actor.nickname}', '{actor.class}', '{actor.level}', '{actor.profile}', '{actor.totalExp}', '{actor.nextRequiredExp}']) {
        assert.ok(text.includes(token), token);
    }
    assert.deepStrictEqual(actorNodes.filter(node => node.type === 'gauge').map(node => node.gauge), ['hp', 'mp', 'tp', 'exp']);
    assert.deepStrictEqual(status.nodes.filter(node => node.type === 'list').map(node => [node.dataSource, node.action.type]), [
        ['actorParameters', 'none'], ['actorEquipment', 'none'], ['actorStates', 'none']
    ]);
    assert.deepStrictEqual(status.nodes.filter(node => node.type === 'button').map(node => node.action.type), ['previousMenuActor', 'nextMenuActor', 'close']);
    assert.strictEqual(status.cancel.type, 'close');
    const states = status.nodes.find(node => node.type === 'list' && node.dataSource === 'actorStates');
    const detail = status.nodes.find(node => node.type === 'text' && node.text === '{context.description}');
    assert.strictEqual(states.contextName, 'selectedState');
    assert.strictEqual(detail.contextName, 'selectedState', 'the highlighted state describes itself under the list');
    assert.strictEqual(detail.x + status.nodes.find(node => node.id === detail.parent).x, states.x + 12, 'the detail box sits in the States column');
});

test('Options, Save, and Load baselines use typed sources and semantic actions only', () => {
    const records = Stock.build({ system: fixtureSystem });
    const [options, save, load] = records.slice(4);
    assert.deepStrictEqual(records.map(record => record.roles), records.map(record => [record.stock]));
    const optionsList = options.nodes.find(node => node.type === 'list');
    assert.deepStrictEqual([options.id, optionsList.dataSource, optionsList.rowText, optionsList.action.type],
        [5, 'options', '{name}  {valueText}', 'optionChange']);
    const saveList = save.nodes.find(node => node.type === 'list');
    const loadList = load.nodes.find(node => node.type === 'list');
    assert.deepStrictEqual([save.id, saveList.dataSource, saveList.includeAutosave, saveList.action.type], [6, 'saveSlots', false, 'saveSlot']);
    assert.deepStrictEqual([load.id, loadList.dataSource, loadList.includeAutosave, loadList.action.type], [7, 'saveSlots', true, 'loadSlot']);
    for (const record of [options, save, load]) {
        assert.equal(record.nodes.some(node => node.action && node.action.type === 'script'), false);
    }
    const detail = load.nodes.filter(node => node.type === 'text').map(node => node.text).join(' ');
    for (const token of ['{context.name}', '{context.title}', '{context.playtime}', '{context.date}', '{context.partyCharacters}']) {
        assert.match(detail, new RegExp(token.replace(/[{}]/g, '\\$&')));
    }
});

test('missing system data falls back to MZ defaults without throwing', () => {
    const records = Stock.build({});
    assert.strictEqual(records.length, 18);
    const box = records[0].nodes.find(n => n.type === 'box');
    assert.deepStrictEqual([box.x, box.y], [(816 - 240) / 2, 624 - 132 - 96]);
    assert.strictEqual(records[1].nodes.filter(n => n.type === 'button').map(b => b.text)[0], '\\TERM[command,4]');
});

test('database seeds missing interfaces and preserves authored records on reload', async t => {
    const os = require('node:os');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-stock-interfaces-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const dataPath = path.join(project, 'data');
    fs.mkdirSync(dataPath);
    fs.writeFileSync(path.join(dataPath, 'System.json'), JSON.stringify(fixtureSystem));
    const DatabaseManager = new Function('RRStockInterfaces', 'require', 'RRJson',
        read('editor/src/DatabaseManager.js') + '\nreturn DatabaseManager;')(Stock, require, require('../src/utils/JsonFiles.js'));
    const manager = new DatabaseManager(); manager.fs = fs; manager.path = path;
    assert.equal(await manager.loadAllData(project), true);
    const generated = [null, ...Stock.build({ system: fixtureSystem })];
    assert.deepStrictEqual(manager.data.userInterfaces, generated);
    assert.strictEqual(Object.keys(manager.data.system).some(key => /^reactor(?:Title|Menu|Status|GameEnd|Options|Save|Load)InterfaceId$/.test(key)), false);
    assert.equal(fs.existsSync(path.join(dataPath, 'UserInterfaces.json')), false, 'loading only seeds in memory');

    const authored = structuredClone(generated);
    authored[1].name = 'My title';
    authored[1].nodes.find(node => node.type === 'box').x = 37;
    const file = path.join(dataPath, 'UserInterfaces.json');
    const bytes = JSON.stringify(authored);
    fs.writeFileSync(file, bytes);
    // Resizing a project must not regenerate or replace authored layouts.
    fs.writeFileSync(path.join(dataPath, 'System.json'), JSON.stringify({ ...fixtureSystem,
        advanced: { screenWidth: 1920, screenHeight: 1080, uiAreaWidth: 1920, uiAreaHeight: 1080 } }));
    assert.equal(await manager.loadAllData(project), true);
    assert.deepStrictEqual(manager.data.userInterfaces, authored);
    assert.equal(fs.readFileSync(file, 'utf8'), bytes);
});

test('runtime and editor understand party faces and party codes', () => {
    const runtime = read('runtime/reactor_ui.js');
    assert.match(runtime, /"icon", "partyFace", "title1", "title2"\]/);
    assert.match(runtime, /case "partyFace": \{[\s\S]*ImageManager\.loadFace\(member\.faceName\(\)\)/);
    assert.match(runtime, /member \? member\.faceIndex\(\) : node\.index/);
    assert.match(runtime, /Window_ReactorUINode\.prototype\.convertEscapeCharacters = function\(text\)/);
    assert.match(runtime, /\\\\GOLD/);
    assert.match(runtime, /PLV\|PCLASS\|PHP\|PMHP\|PMP\|PMMP\|PTP/);
    const editor = read('editor/src/database/DatabaseUserInterfaceEditor.js');
    assert.match(editor, /\['partyFace', tt\('Party face'\)\]/);
    assert.match(editor, /startingMember\(node\.index\)/);
    assert.match(editor, /startingStat\(code\.toUpperCase\(\), Number\(n\) - 1\)/);
    assert.match(read('editor/index.html'), /src\/utils\/StockInterfaces\.js/);
    assert.match(read('editor/src/DatabaseManager.js'), /RRStockInterfaces\.build\(loaded\)/);
});

test('convertPartyCodes resolves slots and leaves stock codes alone', () => {
    const vm = require('vm');
    const members = [
        { level: 7, hp: 120, mhp: 150, mp: 10, mmp: 30, tp: 5, currentClass: () => ({ name: 'Hero' }), faceName: () => 'Actor1', faceIndex: () => 2 }
    ];
    const ctx = {
        window: {}, console, location: { search: '' }, document: { createElement: () => ({}) }, $gameParty: { members: () => members, gold: () => 321 },
        Graphics: {}, PIXI: {}, SceneManager: {}, DataManager: {}, Scene_Boot: function() {}, Scene_Base: function() {},
        Scene_Map: function() {}, Scene_Title: function() {}, Window_Base: function() {}, Window_Selectable: function() {},
        Window_Command: function() {}, Sprite: function() {}, Rectangle: function(x, y, w, h) { this.x = x; this.y = y; this.width = w; this.height = h; },
        Bitmap: function() {}, ImageManager: {}, Input: {}, TouchInput: {}, PluginManager: { registerCommand() {} }, Game_Interpreter: function() {},
        ColorManager: {}, Utils: { isNwjs: () => false, isOptionValid: () => false }, ConfigManager: {}, SoundManager: {}, AudioManager: {}, Point: function() {}
    };
    ctx.window = ctx;
    ctx.globalThis = ctx;
    for (const k of ['Scene_Base', 'Scene_Map', 'Scene_Title', 'Scene_Boot', 'Window_Base', 'Window_Selectable', 'Window_Command', 'Sprite', 'Game_Interpreter']) ctx[k].prototype = {};
    vm.createContext(ctx);
    try { vm.runInContext(read('runtime/reactor_ui.js'), ctx); } catch (e) { /* load-time hooks may need more of the engine; the functions below exist regardless */ }
    const UI = ctx.ReactorUI || ctx.window.ReactorUI;
    assert.ok(UI && typeof UI.convertPartyCodes === 'function', 'ReactorUI.convertPartyCodes is defined');
    assert.strictEqual(UI.convertPartyCodes('\\GOLD \\G'), '321 \\G');
    assert.strictEqual(UI.convertPartyCodes('Lv \\PLV[1] \\PCLASS[1] HP \\PHP[1]/\\PMHP[1] MP \\PMP[1]/\\PMMP[1] \\PTP[1]'), 'Lv 7 Hero HP 120/150 MP 10/30 5');
    assert.strictEqual(UI.convertPartyCodes('\\P[2] \\PLV[2]'), '\\P[2] ', 'an empty slot reads as nothing; \\P stays for the stock converter');
    assert.strictEqual(UI.convertPartyCodes('\\\\GOLD'), '\\\\GOLD', 'an escaped backslash is not a code');
});


test('Items, Skills, Equipment and Shop chain their lists through contexts and wire every workflow', () => {
    const records = Stock.build({ system: fixtureSystem });
    const byStock = kind => records.find(record => record.stock === kind);
    const named = (record, name) => record.nodes.find(node => node.name === name);
    const ids = record => new Set(record.nodes.map(node => node.id));
    for (const record of records.slice(7)) {
        for (const node of record.nodes) {
            if (node.action && ['focusNode', 'equip'].includes(node.action.type)) assert.ok(ids(record).has(node.action.id), `${record.name}: ${node.name} focuses a real node`);
            if (node.backFocus) assert.ok(ids(record).has(node.backFocus), `${record.name}: ${node.name} goes back to a real node`);
        }
        // A HUD (Classic battle or Tactical battle) never takes focus, nor does the Victory interface.
        if (!['battle', 'tactical', 'action', 'firstPerson', 'flight', 'victory'].includes(record.mode)) assert.ok(ids(record).has(record.firstFocus), `${record.name} starts on a real node`);
        assert.deepStrictEqual(record.roles, [record.stock]);
    }
    const item = byStock('item');
    assert.deepStrictEqual([named(item, 'Categories').dataSource, named(item, 'Categories').columns, named(item, 'Categories').action.id],
        ['itemCategories', 4, named(item, 'Items').id]);
    assert.deepStrictEqual([named(item, 'Items').filterContext, named(item, 'Items').action.type, named(item, 'Items').action.contextName], ['selectedCategory', 'use', 'target']);
    assert.deepStrictEqual([named(item, 'Targets').rowLayout, named(item, 'Targets').contextName, named(item, 'Targets').visible.script], ['actorPanel', 'target', 'scene.isSelectingTarget()']);
    const skill = byStock('skill');
    assert.deepStrictEqual([named(skill, 'Skills').filterContext, named(skill, 'Skills').rowText], ['selectedSkillType', '\\I[{icon}]{name}  {cost}']);
    const equip = byStock('equip');
    assert.deepStrictEqual([named(equip, 'Parameters').compareContext, named(equip, 'Parameters').focusable], ['selectedCandidate', false]);
    assert.deepStrictEqual([named(equip, 'Candidates').filterContext, named(equip, 'Candidates').action.type, named(equip, 'Candidates').action.id],
        ['selectedSlot', 'equip', named(equip, 'Slots').id]);
    assert.deepStrictEqual(['Optimize', 'Clear'].map(name => named(equip, name).action.type), ['equipOptimize', 'equipClear']);
    const shop = byStock('shop');
    assert.deepStrictEqual([named(shop, 'Buy').dataSource, named(shop, 'Buy').action.type, named(shop, 'Sell').action.type], ['shopGoods', 'shopBuy', 'shopSell']);
    assert.strictEqual(named(shop, 'Sell').visible.script, '!scene.isPurchaseOnly()', 'a purchase-only shop hides the sell side');
    assert.strictEqual(Stock.buildOne('shop', { system: fixtureSystem }).name, 'Shop');
    assert.strictEqual(Stock.buildOne('gameOver', {}), null);
    const name = byStock('name');
    const field = name.nodes.find(node => node.type === 'input');
    assert.deepStrictEqual([field.inputTarget, field.actorSource, field.onScreenKeys, field.autoEdit, field.action.type, name.firstFocus],
        ['actorName', 'sceneActor', true, true, 'close', field.id], 'the name field edits the actor being named, starts in the grid and closes on OK');
});


test('the Battle baseline is the Demo\'s MOG battle HUD: picture panels in a centred row, placed windows and two cursors', () => {
    const battle = Stock.buildOne('battle', { system: fixtureSystem });
    assert.deepStrictEqual([battle.mode, battle.hideStatusWindow, battle.roles.join(), battle.openTransition], ['battle', true, 'battle', 'slideUp']);
    const panel = battle.nodes.find(node => node.rowLayout === 'actorPanel');
    assert.deepStrictEqual([panel.columns, panel.rowHeight, panel.width, panel.x, panel.y, panel.fill, panel.focusable], [7, 170, 1190, 45, 540, 'none', false],
        '160x170 panels 170 apart, centred, 180 above the bottom');
    const parts = panel.actorElements;
    assert.deepStrictEqual([parts.custom_1.file, parts.custom_1.behind], ['system/BattleHud_Layout', true], 'the panel art behind everything');
    assert.deepStrictEqual([parts.hp.meterImage, parts.hp.meterRows, parts.hp.x, parts.hp.y], ['system/BattleHud_HP_Meter', 2, 74, 49]);
    assert.deepStrictEqual([parts.tpValue.numberImage, parts.tpValue.y], ['system/BattleHud_TP_Number', 99]);
    assert.deepStrictEqual([parts.hpLabel.visible, parts.states.statesMode], [false, 'cycle'], 'the labels are in the panel art; states one at a time');
    const windows = Object.fromEntries(battle.nodes.filter(node => node.type === 'battleWindow').map(node => [node.battleWindow, node]));
    assert.deepStrictEqual(Object.keys(windows).sort(), ['actor', 'actorCommand', 'enemy', 'help', 'item', 'partyCommand', 'skill']);
    assert.deepStrictEqual([windows.actorCommand.followActor, windows.actorCommand.x, windows.actorCommand.y], [true, -19, -383]);
    assert.deepStrictEqual([windows.skill.windowColumns, windows.item.windowColumns, windows.skill.y], [2, 3, 181]);
    assert.strictEqual(windows.partyCommand.file, 'system/BattleHud_Layout_Party');
    const cursor = battle.nodes.find(node => node.type === 'battleCursor');
    assert.deepStrictEqual([cursor.file, cursor.actorFile, cursor.cursorSlide], ['system/BattleCursor_B', 'system/BattleCursor_A', true]);
    const small = Stock.buildOne('battle', { system: { advanced: { screenWidth: 816, screenHeight: 624 } } }).nodes[0];
    assert.deepStrictEqual([small.columns, small.width, small.x, small.y], [4, 680, 68, 444], 'four panels fit an 816x624 screen');
});


test('Stock Layout drops a binding its presentation cannot fill, and Undo restores the record and the binding', () => {
    const Editor = require('../src/database/DatabaseUserInterfaceEditor.js');
    const previous = global.RRStockInterfaces;
    global.RRStockInterfaces = Stock;
    try {
        const system = Object.assign({}, fixtureSystem, { reactorBattleInterfaceId: 8 });
        const editor = Object.create(Editor.prototype);
        const hud = Object.assign(Stock.buildOne('battle', { system }), { id: 8, name: 'Battle' });
        Object.assign(editor, {
            databaseManager: { data: { system } }, wrapper: null, _t: text => text,
            current: editor.normalizeInterface.call({ databaseManager: { data: { system } }, nextNodeId: Editor.prototype.nextNodeId }, hud),
            undoStack: [], redoStack: [], selectedIds: new Set(), selectedId: 0,
            renderTree() {}, renderProperties() {}, refreshFirstFocus() {}, scheduleRender() {}
        });
        const before = JSON.stringify(editor.current);
        assert.equal(editor.applyStockLayout('item'), true);
        assert.deepStrictEqual([editor.current.mode, editor.current.stock, system.reactorBattleInterfaceId], ['scene', 'item', 0],
            'a focused scene cannot be the battle HUD');
        editor.undo();
        assert.deepStrictEqual([editor.current.mode, editor.current.stock, system.reactorBattleInterfaceId], ['battle', 'battle', 8]);
        const { roles: rolesAfter, ...restored } = editor.current;
        const { roles: rolesBefore, ...original } = JSON.parse(before);
        assert.deepStrictEqual(JSON.parse(JSON.stringify(restored)), original);
        editor.redo();
        assert.deepStrictEqual([editor.current.mode, editor.current.stock, system.reactorBattleInterfaceId], ['scene', 'item', 0]);
    } finally {
        if (previous === undefined) delete global.RRStockInterfaces; else global.RRStockInterfaces = previous;
    }
});

test('a save writes no UserInterfaces.json while the seeded stock interfaces are unchanged, and one once an interface is edited', async t => {
    const os = require('node:os');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-stock-interfaces-save-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const dataPath = path.join(project, 'data');
    fs.mkdirSync(dataPath);
    fs.writeFileSync(path.join(dataPath, 'System.json'), JSON.stringify(fixtureSystem));
    const DatabaseManager = new Function('RRStockInterfaces', 'require', 'RRJson',
        read('editor/src/DatabaseManager.js') + '\nreturn DatabaseManager;')(Stock, require, require('../src/utils/JsonFiles.js'));
    const manager = new DatabaseManager(); manager.fs = fs; manager.path = path;
    assert.equal(await manager.loadAllData(project), true);
    const file = path.join(dataPath, 'UserInterfaces.json');
    manager.data.system.gameTitle = 'Changed';
    assert.equal(await manager.saveAllData(project), true);
    assert.equal(fs.existsSync(file), false, 'OK with the interfaces untouched adds no file');
    manager.data.userInterfaces[1].name = 'My title';
    assert.equal(await manager.saveAllData(project), true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[1].name, 'My title', 'an edited interface is written');
});

test('a save writes the seeded stock interfaces once Use As binds one of them, edited or not', async t => {
    const os = require('node:os');
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-stock-interfaces-bound-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const dataPath = path.join(project, 'data');
    fs.mkdirSync(dataPath);
    fs.writeFileSync(path.join(dataPath, 'System.json'), JSON.stringify(fixtureSystem));
    const DatabaseManager = new Function('RRStockInterfaces', 'require', 'RRJson',
        read('editor/src/DatabaseManager.js') + '\nreturn DatabaseManager;')(Stock, require, require('../src/utils/JsonFiles.js'));
    const manager = new DatabaseManager(); manager.fs = fs; manager.path = path;
    assert.equal(await manager.loadAllData(project), true);
    const file = path.join(dataPath, 'UserInterfaces.json');
    manager.data.system.reactorTitleInterfaceId = 1;
    assert.equal(await manager.saveAllData(project), true);
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8'))[1].id, 1, 'the bound record is on disk for the game to find');
});

test('a save writes the seeded stock interfaces once a Call User Interface command was confirmed, in that project only', async t => {
    const os = require('node:os');
    const projects = ['rr-stock-interfaces-called-', 'rr-stock-interfaces-other-'].map(prefix => {
        const project = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
        t.after(() => fs.rmSync(project, { recursive: true, force: true }));
        fs.mkdirSync(path.join(project, 'data'));
        fs.writeFileSync(path.join(project, 'data', 'System.json'), JSON.stringify(fixtureSystem));
        return project;
    });
    const fileOf = project => path.join(project, 'data', 'UserInterfaces.json');
    const DatabaseManager = new Function('RRStockInterfaces', 'require', 'RRJson',
        read('editor/src/DatabaseManager.js') + '\nreturn DatabaseManager;')(Stock, require, require('../src/utils/JsonFiles.js'));
    const manager = new DatabaseManager(); manager.fs = fs; manager.path = path;
    assert.equal(await manager.loadAllData(projects[0]), true);
    assert.equal(await manager.saveAllData(projects[0]), true);
    assert.equal(fs.existsSync(fileOf(projects[0])), false, 'nothing asked for it yet');

    // What the dialog's OK does before it hands the command back.
    const CallUserInterfaceEditor = require('../src/event/commands/CallUserInterfaceEditor.js');
    const dialog = new CallUserInterfaceEditor(manager);
    assert.match(CallUserInterfaceEditor.prototype.show.toString(),
        /close\(\);\s*this\.needInterfacesFile\(\);\s*callback\(CallUserInterfaceEditor\.build\(/, 'OK asks for the file');
    dialog.needInterfacesFile();
    assert.equal(await manager.saveAllData(projects[0]), true);
    assert.equal(JSON.parse(fs.readFileSync(fileOf(projects[0]), 'utf8'))[1].id, 1,
        'the record the command names is on disk for the game to find, with no interface bound or edited');

    // Another project opened afterwards is not given a file it never asked for.
    assert.equal(await manager.loadAllData(projects[1]), true);
    manager.data.system.gameTitle = 'Changed';
    assert.equal(await manager.saveAllData(projects[1]), true);
    assert.equal(fs.existsSync(fileOf(projects[1])), false);
});
