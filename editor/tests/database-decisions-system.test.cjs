'use strict';
// Database audit of 2026-12-03, decisions 1, 11 and 19: a title screen or
// main menu that is a User Interface says so where its old controls stand;
// what a Reactor Feature that is off would author is not on offer; and the
// two battle settings the game read without a control have one.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const src = (...parts) => path.join(editorRoot, 'src', ...parts);
const read = (...parts) => fs.readFileSync(src(...parts), 'utf8');
const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');
const escapeHtml = text => String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const ReactorFeatures = require(src('ReactorFeatures.js'));
const features = ReactorFeatures.on ? ReactorFeatures : globalThis.ReactorFeatures;

/** An element a card is written into: only its markup is kept. */
const element = () => ({ innerHTML: '', className: '', style: {} });

/** System 1's editor, loaded as the page loads it, over a window of the test's own. */
function system1(window = {}) {
    const context = {
        console: { log() {}, debug() {}, warn() {}, error() {} }, window, rrEscapeHtml: escapeHtml, setTimeout,
        document: { createElement: element, getElementById: () => null, querySelector: () => null }
    };
    const Editor = vm.runInNewContext(`${read('database', 'DatabaseSystem1Editor.js')}\nDatabaseSystem1Editor;`, context);
    const editor = Object.create(Editor.prototype);
    Object.assign(editor, {
        databaseManager: { mutationGeneration: 0, data: {}, getTroops: () => [], getCommonEvents: () => [], getMaxBattleMembers: () => 4 },
        projectManager: { getCurrentProject: () => null },
        parentEditor: { _databaseSession: 1 }
    });
    return { Editor, editor, context };
}

/** The Battles card's fields as `writeBattleMode` asks for them: a class selector to a value or a tick. */
function battleFields(fields) {
    return { querySelector: selector => (selector in fields ? (typeof fields[selector] === 'boolean' ? { checked: fields[selector] } : { value: fields[selector] }) : null) };
}

const titleInterface = { id: 2, name: 'My "Title"', mode: 'scene', roles: ['title'], nodes: [] };
const menuInterface = { id: 3, name: 'Camp Menu', mode: 'scene', stock: 'menu', nodes: [] };

//-----------------------------------------------------------------------------
// Decision 1

test('a bound title screen or main menu is found as the game finds it', () => {
    const { Editor } = system1();
    const list = [null, { id: 1, name: 'HUD', mode: 'overlay', roles: ['title'] }, titleInterface, menuInterface];
    assert.equal(Editor.boundInterface({ reactorTitleInterfaceId: 2 }, list, 'title'), titleInterface);
    assert.equal(Editor.boundInterface({ reactorMenuInterfaceId: 3 }, list, 'menu'), menuInterface, 'a stock record with no roles counts by what it was made as');
    assert.equal(Editor.boundInterface({}, list, 'title'), null, 'no assignment: the stock scene');
    assert.equal(Editor.boundInterface({ reactorTitleInterfaceId: 9 }, list, 'title'), null, 'a record that is gone');
    assert.equal(Editor.boundInterface({ reactorTitleInterfaceId: 1 }, list, 'title'), null, 'an overlay replaces no scene');
    assert.equal(Editor.boundInterface({ reactorTitleInterfaceId: 3 }, list, 'title'), null, 'a record not marked for the title');
    assert.equal(Editor.boundInterface({ reactorTitleInterfaceId: 2 }, undefined, 'title'), null);
    // The game's own test, so the two cannot drift apart unseen.
    const game = runtime('reactor_ui.js');
    assert.match(game, /title: \{ field: "reactorTitleInterfaceId", scene: "Scene_Title" \}/);
    assert.match(game, /menu: \{ field: "reactorMenuInterfaceId", scene: "Scene_Menu" \}/);
    assert.match(game, /this\.storedMode\(raw\) === "scene" && roles\.includes\(role\) \? id : 0/);
    assert.equal(Editor.BOUND_SCENES.title.field, 'reactorTitleInterfaceId');
    assert.equal(Editor.BOUND_SCENES.menu.field, 'reactorMenuInterfaceId');
});

test('the line names the interface, as a link that opens it in User Interfaces', () => {
    const { Editor } = system1();
    assert.equal(Editor.boundLine('title', titleInterface), 'The title screen is the interface "My "Title"". Edit it in User Interfaces.');
    assert.equal(Editor.boundLine('menu', { id: 4, name: '' }), 'The main menu is the interface "#4". Edit it in User Interfaces.');
    const note = Editor.boundNote('menu', menuInterface);
    assert.match(note, /The main menu is the interface &quot;<button type="button" class="rr-workshop-link" data-open-interface="3">Camp Menu<\/button>&quot;\. Edit it in User Interfaces\./);
    const opened = [];
    const link = { dataset: { openInterface: '3' }, addEventListener(type, handler) { this.click = handler; } };
    Editor.wireBoundNotes({ querySelectorAll: () => [link] }, { openDatabase: (type, options) => opened.push([type, options.select]) });
    link.click();
    assert.deepEqual(opened, [['userInterfaces', 3]]);
});

test('System 1: the Title Screen card stands down while the title is an interface, and the game title stays', () => {
    const { editor } = system1();
    const system = { gameTitle: 'Quest', title1Name: 'Castle', optDrawTitle: true, reactorTitleInterfaceId: 2 };
    const titleCard = () => editor.createColumn2(system);
    // The card alone is wanted: the column's other cards are not built here.
    const cards = [];
    editor.keyedSection = (key, title, content) => { cards.push({ key, content }); if (key === 'title-screen') throw new Error('stop'); return element(); };
    const draw = interfaces => { cards.length = 0; editor.databaseManager.data.userInterfaces = interfaces; assert.throws(titleCard, /stop/); return cards[0].content; };

    const free = draw([null, null, null]);
    assert.doesNotMatch(free, /disabled|opacity|system-bound-note/, 'not bound: as before');
    const bound = draw([null, null, titleInterface]);
    assert.match(bound, /The title screen is the interface &quot;<button[^>]*data-open-interface="2">My &quot;Title&quot;<\/button>&quot;/);
    assert.match(bound, /class="system-title-controls" style="opacity: 0\.5;"/);
    assert.equal((bound.match(/title-image-picker-btn rr-btn-chip" data-title-layer="[12]" disabled/g) || []).length, 2);
    assert.match(bound, /data-field="optDrawTitle" disabled/);
    assert.match(bound, /cursor: pointer;" disabled>\s*Command Window Settings/);

    const source = read('database', 'DatabaseSystem1Editor.js');
    // The window caption and the saves still read the game title: its field is its own card and is never locked.
    const gameTitle = source.slice(source.indexOf("this.keyedSection('game-title'"), source.indexOf('// Row 2: Starting Party'));
    assert.match(gameTitle, /data-system-field="gameTitle">/);
    assert.doesNotMatch(gameTitle, /disabled|titleOff/);
    assert.match(source, /DatabaseSystem1Editor\.wireBoundNotes\(container, this\.parentEditor\);/);
});

test('System 2: the Menu Commands ticks stand down while the main menu is an interface', () => {
    const { Editor, context } = system1();
    context.DatabaseSystem1Editor = Editor;
    const System2 = vm.runInNewContext(`${read('database', 'DatabaseSystem2Editor.js')}\nDatabaseSystem2Editor;`, context);
    const editor = Object.create(System2.prototype);
    editor.keyedSection = (key, title, content) => content;
    const draw = interfaces => { editor.databaseManager = { data: { userInterfaces: interfaces } }; return editor.createMenuCommandsSection({ reactorMenuInterfaceId: 3 }); };
    const free = draw([null]);
    assert.equal((free.match(/sys2-menu-cmd/g) || []).length, 6);
    assert.doesNotMatch(free, /disabled|opacity|system-bound-note/);
    const bound = draw([null, null, null, menuInterface]);
    assert.match(bound, /The main menu is the interface &quot;<button[^>]*data-open-interface="3">Camp Menu<\/button>/);
    assert.equal((bound.match(/sys2-menu-cmd" data-idx="\d" checked disabled>/g) || []).length, 6);
    assert.match(bound, /gap: 6px; opacity: 0\.5;/);
    assert.match(read('database', 'DatabaseSystem2Editor.js'), /DatabaseSystem1Editor\.wireBoundNotes\(container, this\.parentEditor\);/);
});

test('Terms: the words only a bound title or menu showed are greyed; the ones battles read stay', () => {
    const source = read('DatabaseEditorUI.js');
    const terms = source.slice(source.indexOf('    showTermsEditor() {'));
    assert.match(terms, /boundScenes\[role\] = S1 \? S1\.boundInterface\(system, interfaces, role\) : null;/);
    assert.match(terms, /shownBy && shownBy\.every\(role => boundScenes\[role\]\)/);
    assert.match(terms, /data-index="\$\{index\}"[^\n]*\$\{locked \? ' disabled' : ''\}>/);
    assert.match(terms, /\$\{locked \? ' style="opacity: 0\.5;"' : ''\}/);
    assert.match(terms, /rr-terms-fields-four">\$\{commandNotes\}\$\{renderArrayFields\('commands', arrays\.commands\)\}/);
    assert.match(terms, /S1\?\.wireBoundNotes\(detailEl, this\);/);

    const DatabaseEditorUI = require(src('DatabaseEditorUI.js'));
    const words = DatabaseEditorUI.SCENE_ONLY_COMMAND_WORDS;
    // The places the stock interfaces copied their words from (StockInterfaces.js COMMANDS).
    const stock = read('utils', 'StockInterfaces.js');
    const places = Object.fromEntries([...stock.slice(stock.indexOf('const COMMANDS = {'), stock.indexOf('const DEFAULT_COMMANDS')).matchAll(/(\w+): (\d+)/g)].map(found => [found[1], Number(found[2])]));
    for (const key of ['equip', 'status', 'formation', 'save']) assert.deepEqual(words[places[key]], ['menu'], key);
    for (const key of ['newGame', 'continue']) assert.deepEqual(words[places[key]], ['title'], key);
    assert.deepEqual(words[places.options], ['title', 'menu'], 'Options is on both: greyed once both are interfaces');
    // Item, Skill and Game End are also battle commands in the game: never locked.
    for (const key of ['item', 'skill', 'gameEnd']) assert.equal(words[places[key]], undefined, key);
    assert.match(runtime('reactor_fight_tactical.js'), /this\.addCommand\(TextManager\.skill, "skill"/);
    assert.match(runtime('reactor_fight_tactical.js'), /this\.addCommand\(TextManager\.item, "item"/);
    assert.match(runtime('reactor_fight_menu.js'), /this\.addCommand\(TextManager\.gameEnd, "gameEnd"\)/);
    // The labels the page gives those places are the words meant.
    const labels = /commands: \[\s*([^\]]+)\]/.exec(terms)[1].split(',').map(label => label.trim().replace(/^'|'$/g, ''));
    assert.deepEqual(Object.keys(words).map(index => labels[index]), ['Equip', 'Status', 'Formation', 'Save', 'Options', 'New Game', 'Continue']);
});

//-----------------------------------------------------------------------------
// Decision 11

test('the command picker offers quest and on-map battle commands only while their feature is on', () => {
    const EventCommandPicker = require(src('event', 'EventCommandPicker.js'));
    const system = {};
    const saved = globalThis.window;
    globalThis.window = { ReactorFeatures: features, reactor: { projectController: { databaseManager: { getSystem: () => system } } } };
    try {
        const picker = new EventCommandPicker();
        const all = [];
        for (const tab of Object.values(picker.commandData)) for (const column of tab.columns) for (const section of column.sections) all.push(...section.commands);
        const offered = () => new Set(all.filter(command => picker._available(command)).map(command => command.reactor || command.code));
        const quests = ['QuestSet', 'QuestObjective', 'QuestReward', 'OpenQuestLog'];
        const battles = ['StartMapBattle', 'SpawnUnit', 'ChangeUnitSide', 'RemoveUnit', 'EndMapBattle', 'ChangeBattleGoal', 'ChangeBattleMode', 'SetTerrainCost'];
        for (const name of quests) assert.ok(all.filter(command => command.reactor === name).every(command => command.feature === 'quests'), name);
        for (const name of battles) assert.ok(all.filter(command => command.reactor === name).every(command => command.feature === 'mapBattles'), name);
        assert.equal(all.filter(command => command.reactor === 'StartMapBattle').length, 2, 'listed in two places, both gated');

        let now = offered();
        for (const name of quests.concat(battles)) assert.ok(now.has(name), `${name} is offered by default`);
        features.set('quests', false, system);
        now = offered();
        for (const name of quests) assert.ok(!now.has(name), `${name} goes with Quests off`);
        for (const name of battles) assert.ok(now.has(name), `${name} stays`);
        features.set('quests', true, system);
        features.set('mapBattles', false, system);
        now = offered();
        for (const name of battles) assert.ok(!now.has(name), `${name} goes with On-Map Battles off`);
        for (const name of quests) assert.ok(now.has(name), `${name} stays`);
        assert.ok(now.has(301), 'Battle Processing stays: it is the battle screen');
        // A search does not bring them back, and a section left empty is not drawn.
        assert.equal((picker.matches('spawn unit') || []).length, 0);
        features.set('mapBattles', true, system);
        assert.ok(offered().has('SpawnUnit'));
    } finally {
        if (saved === undefined) delete globalThis.window; else globalThis.window = saved;
    }
    // The keys are the ones the game gates the same commands with.
    assert.match(runtime('reactor_fight.js'), /F\.mapBattlesOn = function\(\) \{\s*return typeof root\.ReactorFeatures === "undefined" \|\| root\.ReactorFeatures\.on\("mapBattles"\);/);
    assert.match(runtime('reactor_quests.js'), /ReactorQuests\.featureOn = function\(\) \{\s*return typeof ReactorFeatures === "undefined" \|\| ReactorFeatures\.on\("quests"\);/);
});

test('System 1: with On-Map Battles off the battle mode stands down and says why', () => {
    const system = { reactorBattle: { mode: 'tactical', turns: 'team' } };
    const on = system1({ ReactorFeatures: features });
    const shown = on.editor.createBattlesSection(system).innerHTML;
    assert.match(shown, /<select id="system-battle-mode" class="database-field-value system-battle-mode">/);
    assert.match(shown, /Classic is the separate battle screen/);
    assert.equal(on.Editor.mapBattlesOff(system), false);

    features.set('mapBattles', false, system);
    const off = system1({ ReactorFeatures: features });
    assert.equal(off.Editor.mapBattlesOff(system), true);
    const card = off.editor.createBattlesSection(system).innerHTML;
    assert.match(card, /<select id="system-battle-mode" class="database-field-value system-battle-mode" disabled style="opacity: 0\.5;">/);
    assert.match(card, /On-map battles are off in Reactor Features, so every battle is fought on the battle screen\./);
    assert.doesNotMatch(card, /Classic is the separate battle screen/);
    assert.match(card, /<select id="system-battle-screen" class="database-field-value system-battle-screen">/, 'the battle screen\'s own settings stay');

    // The rows only a battle on the map reads: greyed, their controls disabled.
    const control = () => ({ disabled: false, style: {}, matches: () => true, querySelectorAll: () => [] });
    const inner = { disabled: false };
    const rows = [control(), Object.assign(control(), { matches: () => false, querySelectorAll: () => [inner] })];
    const asked = [];
    const container = { querySelectorAll: selector => { asked.push(selector); return rows; } };
    off.editor.lockMapBattleRows(container, system);
    assert.deepEqual(asked, ['.system-battle-mode-grid [data-tactical], .system-battle-mode-grid [data-on-map]']);
    assert.ok(rows.every(row => row.style.opacity === '0.5'));
    assert.equal(rows[0].disabled, true);
    assert.equal(inner.disabled, true);
    on.editor.lockMapBattleRows({ querySelectorAll: () => { throw new Error('nothing is locked while the feature is on'); } }, {});
    assert.equal(system1().Editor.mapBattlesOff({}), false, 'no registry: nothing is gated');
    assert.match(read('database', 'DatabaseSystem1Editor.js'), /this\.lockMapBattleRows\(container, system\);/);
});

//-----------------------------------------------------------------------------
// Decision 19

test('System 1: control hints and skippable cinematics have a tick each, stored as the game reads them', () => {
    const { editor } = system1();
    const card = editor.createBattlesSection({}).innerHTML;
    assert.match(card, /<input type="checkbox" class="system-battle-hints" checked>\s*<span data-i18n-text-source="Show control hints">/);
    assert.match(card, /<input type="checkbox" class="system-battle-cineskip" checked>\s*<span data-i18n-text-source="Cinematics can be skipped">/);
    const stored = editor.createBattlesSection({ reactorBattle: { hints: false, cinematic: { level: 'some', slowMotion: true, skip: false } } }).innerHTML;
    assert.match(stored, /class="system-battle-hints" >/);
    assert.match(stored, /class="system-battle-cineskip" >/);

    const base = { '.system-battle-mode': 'classic', '.system-battle-turns': 'team', '.system-battle-cinematic': 'some', '.system-battle-slowmo': true };
    const write = (system, fields) => { editor._battleFound = null; editor.writeBattleMode(battleFields(Object.assign({}, base, fields)), system); return system; };
    // Both ticked is the game's own: nothing is stored.
    assert.equal('reactorBattle' in write({}, { '.system-battle-hints': true, '.system-battle-cineskip': true }), false);
    assert.deepEqual(JSON.parse(JSON.stringify(write({}, { '.system-battle-hints': false, '.system-battle-cineskip': true }).reactorBattle)),
        { mode: 'classic', turns: 'team', hints: false });
    assert.deepEqual(JSON.parse(JSON.stringify(write({}, { '.system-battle-hints': true, '.system-battle-cineskip': false }).reactorBattle)),
        { mode: 'classic', turns: 'team', cinematic: { level: 'some', slowMotion: true, skip: false } });
    // Ticked again, the keys go.
    const back = write({ reactorBattle: { mode: 'tactical', turns: 'team', hints: false, cinematic: { level: 'every', slowMotion: true, skip: false } } },
        { '.system-battle-mode': 'tactical', '.system-battle-cinematic': 'every', '.system-battle-hints': true, '.system-battle-cineskip': true });
    assert.deepEqual(JSON.parse(JSON.stringify(back.reactorBattle)), { mode: 'tactical', turns: 'team', cinematic: { level: 'every', slowMotion: true } });
    // A card drawn without the ticks keeps what the project stored.
    const kept = write({ reactorBattle: { mode: 'tactical', turns: 'team', hints: false, cinematic: { level: 'some', slowMotion: true, skip: false } } }, { '.system-battle-mode': 'tactical' });
    assert.equal(kept.reactorBattle.hints, false);
    assert.equal(kept.reactorBattle.cinematic.skip, false);

    const source = read('database', 'DatabaseSystem1Editor.js');
    assert.match(source, /'\.system-battle-facing', '\.system-battle-cineskip', '\.system-battle-hints'\]\) \{/, 'both write as they change, and only then');

    // The game: System.json > reactorBattle, `hints === false` and `cinematic.skip !== false`.
    assert.match(runtime('reactor_fight.js'), /F\.systemSettings = function\(\) \{\s*const settings = typeof \$dataSystem !== "undefined" && \$dataSystem \? \$dataSystem\.reactorBattle : null;/);
    assert.match(runtime('reactor_fight_tactical.js'), /if \(F\.systemSettings\(\)\.hints === false\) return false;/);
    const camera = runtime('reactor_fight_camera.js');
    assert.match(camera, /const system = F\.systemSettings \? F\.systemSettings\(\)\.cinematic : null;/);
    assert.match(camera, /skip: source\.skip !== false/);
    assert.match(camera, /if \(C\.settings\(\)\.skip && D\._frame >= C\.SKIP_GUARD && D\.skipPressed\(\)\) D\.skip\(\);/);
});
