// What the Database audit of 2026-12-03 fixed, one test per join that was wrong.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const src = (...parts) => path.join(editorRoot, 'src', ...parts);
const read = (...parts) => fs.readFileSync(src(...parts), 'utf8');
const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');
const EventCommandList = require(src('event', 'EventCommandList.js'));
const cmd = (code, indent, parameters = []) => ({ code, indent, parameters });

test('the Database window does not outlive the project it opened on', () => {
    const controller = read('ProjectController.js');
    const notify = controller.slice(controller.indexOf('    _notifyProjectChanged() {'));
    assert.match(notify.slice(0, 1400), /reactor\?\.databaseEditorUI\?\.setCurrentProject\?\.\(this\.currentProject \|\| null\);/);
    const DatabaseEditorUI = require(src('DatabaseEditorUI.js'));
    const ui = Object.create(DatabaseEditorUI.prototype);
    ui.databaseManager = { data: { actors: [null, { id: 1, name: 'B' }] }, dataGeneration: 2 };
    ui._dataSnapshot = JSON.stringify({ actors: [null, { id: 1, name: 'A' }] });
    ui._dataSnapshotGeneration = 1;
    ui._markDatabaseMutation = () => { throw new Error('nothing is put back'); };
    ui.revertDatabaseSnapshot();
    assert.equal(ui.databaseManager.data.actors[1].name, 'B', 'a copy of other data is dropped, not restored');
    assert.equal(ui._dataSnapshot, null);
});

test('a common event keeps what follows a run of Show Text boxes, whichever box is edited', () => {
    const source = read('database', 'DatabaseCommonEventEditor.js');
    assert.match(source, /event\.list\.splice\(run\.startIndex, run\.count\);/);
    assert.match(source, /event\.list\.splice\(run\.startIndex \+ i, 0, cmd\)/);
    assert.match(source, /activeIndex: run\.activeIndex/);
});

test('one Conditional Branch replace and one Else question for map events, common events and troop pages', () => {
    const list = () => [cmd(111, 0, [0, 1, 0]), cmd(230, 1, [5]), cmd(0, 1), cmd(411, 0), cmd(230, 1, [9]), cmd(0, 1), cmd(412, 0), cmd(0, 0)];
    // Else unticked: its commands go.
    const without = list();
    EventCommandList.replaceConditionalBranch(without, 0, [cmd(111, 0, [0, 2, 0]), cmd(412, 0)]);
    assert.deepEqual(without.map(row => row.code), [111, 230, 0, 412, 0]);
    assert.equal(without[0].parameters[1], 2);
    // Else added to a branch whose first body ends in its empty row: it gets one too.
    const plain = [cmd(111, 1, [0, 1, 0]), cmd(230, 2, [5]), cmd(0, 2), cmd(412, 1), cmd(0, 0)];
    EventCommandList.replaceConditionalBranch(plain, 0, [cmd(111, 0, [0, 1, 0]), cmd(411, 0), cmd(412, 0)]);
    assert.deepEqual(plain.map(row => [row.code, row.indent]), [[111, 1], [230, 2], [0, 2], [411, 1], [0, 2], [412, 1], [0, 0]]);
    for (const file of ['DatabaseTroopEditor.js', 'DatabaseCommonEventEditor.js']) {
        const source = read('database', file);
        assert.match(source, /ECL\.replaceConditionalBranch\(/, file);
        assert.match(source, /beforeStore: commands => ECL\.confirmLostElse\(/, file);
        assert.match(source, /if \(ECL\.isMadeLoopCheck\(/, file);
    }
    assert.equal(EventCommandList.isMadeLoopCheck([cmd(112, 0), cmd(111, 1, [0, 1, 0])], 1), false, 'an ordinary branch under a Loop row');
});

test('a troop page is not offered a route, a balloon or a battle inside the battle; a common event route goes in with its rows', () => {
    const EventCommandPicker = require(src('event', 'EventCommandPicker.js'));
    const picker = Object.create(EventCommandPicker.prototype);
    picker.context = 'troop';
    for (const code of [205, 213, 301]) assert.equal(picker._available({ name: 'x', code }), false, String(code));
    assert.equal(picker._available({ name: 'Show Text', code: 101 }), true);
    picker.context = 'map';
    assert.equal(picker._available({ name: 'Set Movement Route', code: 205 }), true);
    assert.match(read('database', 'DatabaseCommonEventEditor.js'), /insertAndRefresh\(\[route, \.\.\.steps\.map\(step => \(\{ code: 505,/);
});

test('record lists: the Delete key asks, a missing file starts at slot 1, a grown class has slots', () => {
    const ui = read('DatabaseEditorUI.js');
    const key = ui.slice(ui.indexOf("if (event.key === 'Delete' || event.key === 'Backspace') {"));
    assert.match(key.slice(0, 500), /deleteBtn\.onclick\(\);/);
    assert.ok(!/entries\.forEach\(entry => this\.clearDatabaseEntry/.test(key.slice(0, 500)));
    assert.match(ui, /template = Object\.assign\(\{\}, template, \{ rrEquipSlots: RREquipSlots\.standard\(/);
    assert.match(read('DatabaseManager.js'), /static get RECORD_LISTS\(\) \{\n\s*return \['Actors\.json',[^\]]*'Troops\.json'/);
    assert.match(read('DatabaseManager.js'), /if \(DatabaseManager\.RECORD_LISTS\.includes\(filename\)\) return \[null\];/);
});

test('a tileset\'s whole 3D data follows it on copy and clear, and goes when the maximum drops', () => {
    const DatabaseEditorUI = require(src('DatabaseEditorUI.js'));
    const ui = Object.create(DatabaseEditorUI.prototype);
    const store = { tilesets: { 3: { 2048: 'upright' } }, objects: { 3: [{ name: 'tree' }] }, materials: { 3: { 5: 'roof' } }, standIns: {} };
    ui.databaseManager = { data: { tileset3d: store } };
    const copy = ui.tileset3DClasses(3);
    assert.deepEqual(Object.keys(copy).sort(), ['materials', 'objects', 'rr3d', 'tilesets']);
    ui.setTileset3DClasses(7, copy);
    assert.deepEqual(store.objects[7], [{ name: 'tree' }]);
    assert.deepEqual(store.materials[7], { 5: 'roof' });
    ui.setTileset3DClasses(3, null);
    assert.equal(store.tilesets[3], undefined);
    assert.equal(store.objects[3], undefined);
    assert.equal(store.materials[3], undefined);
    ui.setTileset3DClasses(9, { 2048: 'flat' });
    assert.deepEqual(store.tilesets[9], { 2048: 'flat' }, 'a copy made before this change still pastes');
    assert.equal(ui.tileset3DClasses(4), null);
    assert.match(read('DatabaseManager.js'), /for \(const id of Object\.keys\(held\)\) if \(Number\(id\) > newMax\) delete held\[id\];/);
});

test('a record that is gone is shown as missing, not as the first one', () => {
    assert.match(read('database', 'DatabaseActorEditor.js'), /allClasses\.some\(cls => cls\.id === actor\.classId\) \? ''/);
    assert.match(read('database', 'DatabaseClassEditor.js'), /skills\.some\(skill => skill && skill\.id === draft\.skillId\) \? ''/);
    const troop = read('database', 'DatabaseTroopEditor.js');
    assert.match(troop, /enemyAt >= 0 && enemyAt < members\.length \? ''/);
    assert.match(troop, /actors\.some\(a => a && a\.id === c\.actorId\) \? ''/);
    {
        const sandbox = { window: { I18n: null }, rrEscapeHtml: text => String(text), globalThis: {}, console };
        const DatabaseTraitEditor = require('node:vm').runInNewContext(read('database', 'DatabaseTraitEditor.js') + '\nDatabaseTraitEditor;', sandbox);
        const editor = Object.create(DatabaseTraitEditor.prototype);
        editor.databaseManager = { getStates: () => [null, { id: 1, name: 'Poison' }], getSkills: () => [null, { id: 1, name: 'Fire' }] };
        assert.match(editor._stateOptions(13, { code: 13, dataId: 25, value: 1 }), /^<option value="25" selected>#25 \(Missing\)<\/option>/);
        assert.ok(!/Missing/.test(editor._stateOptions(13, { code: 13, dataId: 1, value: 1 })));
        assert.ok(!/Missing/.test(editor._stateOptions(14, { code: 13, dataId: 25, value: 1 })), 'only on the row that is the trait');
        assert.match(editor._typeOptions(['', 'Fire', ''], 11, { code: 11, dataId: 2, value: 0.5 }), /#2 \(Missing\)/);
        assert.match(editor._skillOptions(43, { code: 43, dataId: 9, value: 1 }), /#9 \(Missing\)/);
    }
});

test('a trait\'s percent keeps its decimals', () => {
    for (const file of ['DatabaseTraitEditor.js', 'DatabaseCommonUI.js']) {
        const source = read('database', file);
        assert.ok(!source.includes('Math.round(trait.value * 100)'), file);
        assert.ok(source.includes('Math.round(trait.value * 10000) / 100'), file);
    }
    assert.equal(Math.round(1.075 * 10000) / 100, 107.5);
    assert.equal(Math.round(0.005 * 10000) / 100, 0.5);
});

test('Switches & Variables finds uses in routes, Battle Processing, script operands and Reactor commands', () => {
    const uses = require(src('database', 'SwitchVariableUses.js'));
    const route = { list: [{ code: 27, parameters: [12] }, { code: 28, parameters: [13] }, { code: 45, parameters: ['$gameVariables.setValue(9, 1)'] }, { code: 0 }] };
    assert.deepEqual(uses.commandRefs(205, [0, route]), [['switch', 12], ['switch', 13], ['variable', 9]]);
    assert.deepEqual(uses.commandRefs(505, [route.list[0]]), [], 'the 505 rows only show the route; counted once, on the 205');
    assert.deepEqual(uses.commandRefs(301, [1, 44, false, false]), [['variable', 44]]);
    assert.deepEqual(uses.commandRefs(301, [0, 44, false, false]), []);
    assert.deepEqual(uses.commandRefs(122, [5, 5, 0, 4, '$gameVariables.value(8) + 1']), [['variable', 5], ['variable', 8]]);
    assert.deepEqual(uses.commandRefs(357, ['RPGReactor', 'StartMapBattle', '', { objective: 'switch', goalSwitchId: '7', resultVariable: '3' }]), [['switch', 7], ['variable', 3]]);
    assert.deepEqual(uses.commandRefs(357, ['RPGReactor', 'ScopedWait', '', { mode: 'variable', variableId: '6', switchId: '2' }]), [['variable', 6]]);
    assert.deepEqual(uses.commandRefs(357, ['RPGReactor', 'SpawnUnit', '', { at: 'variables', x: '4', y: '5' }]), [['variable', 4], ['variable', 5]]);
    assert.deepEqual(uses.commandRefs(357, ['SomePlugin', 'StartMapBattle', '', { resultVariable: '3' }]), []);
    const index = uses.scan({ maps: [{ id: 1, name: 'Town', data: { events: [null, { id: 1, name: 'Guard', pages: [{ conditions: {}, moveRoute: route, list: [cmd(0, 0)] }] }] } }] });
    assert.equal(index.uses('switch', 12).length, 1, 'a page\'s own route');
    assert.equal(index.uses('switch', 12)[0].what, 'route');
    assert.match(read('database', 'DatabaseSwitchVariableNames.js'), /if \(index\.uses\(kind, id\)\.length\) inUse\+\+;/, 'lowering the maximum counts the numbers still used');
});

test('game: an actor whose class is gone, a zero in the EXP curve, and words with numbers', () => {
    const battlers = runtime('reactor_objects_battlers.js');
    assert.match(battlers, /if \(!\$dataClasses\[this\._classId\]\) \{\n\s*const first = \$dataClasses\.findIndex\(entry => !!entry\);/);
    assert.match(battlers, /const acc_b = c\.expParams\[3\] \|\| 1;/);
    assert.ok(!/ReactorText\.language\(\) !== "en"\) \{\n\s*const numbers/.test(runtime('reactor_text.js')));
});

test('game: skills and items in battles on the map', () => {
    const fight = runtime('reactor_fight.js');
    assert.match(fight, /animationId = subject && subject\.attackAnimationId1 \? subject\.attackAnimationId1\(\) \|\| 0 : 0;/, 'an enemy\'s own attack animation');
    assert.match(fight, /else if \(battler\.isHidden && battler\.isHidden\(\)\) this\.removeUnit\(target\);/, 'Special Effect: Escape takes the unit out of the battle');
    const action = runtime('reactor_fight_action.js');
    const use = action.slice(action.indexOf('Game_Fight.prototype.actionUse = function'));
    assert.match(use.slice(0, 2200), /if \(item\.scope === 0\) \{[\s\S]*?action\.applyGlobal\(\);\n\s*return true;/, 'no Scope: used with no target');
    assert.match(runtime('reactor_ui.js'), /action\.isForAllAlliesButUser\(\) && DataManager\.isSkill\(item\)\) targets = targets\.filter\(member => member !== user\);/);
    assert.match(runtime('reactor_fight_tactical.js'), /const ids = effect\.dataId \? \[effect\.dataId\] : \(subject && subject\.attackStates \? subject\.attackStates\(\) : \[\]\);/);
    assert.match(runtime('reactor_vehicles_combat.js'), /ReactorFight\.recordTactics\(weapon\)/);
    assert.match(runtime('reactor_battle_presentation.js'), /if\(!event\)\{console\.warn\('Action sequence: common event #'/);
});

test('Action Sequences and Animations: the small joins', () => {
    const B = require(src('battle', 'BattleData.js'));
    assert.equal(B.step('impact').role, 'allTargets', 'a new Apply Action Effect lands on the targets');
    assert.equal(B.step('motion').role, 'user');
    assert.equal(fs.readFileSync(src('battle', 'BattleData.js'), 'utf8'), runtime('reactor_battle_data.js'), 'the editor\'s and the game\'s copies are one file');
    const sequence = read('database', 'DatabaseActionSequenceEditor.js');
    assert.match(sequence, /else if\(step\.type==='impact'\)details\.push\(role\);/);
    assert.match(sequence, /group\?t\(B\.optionLabel\(step\.role\)\)/);
    const animation = read('database', 'DatabaseAnimationEditor.js');
    assert.match(animation, /if \(timing\.flashColor && timing\.flashScope !== 0\) \{/);
    assert.match(animation, /clamp\(intOr\('cell-scale', 100\), 0, 1000\)/);
    assert.match(animation, /flashScope: timing\.scope === 2 \|\| timing\.scope === 3 \? timing\.scope : 1,/);
});

test('editor pages: what they show is what the game does', () => {
    const elements = read('database', 'ActionElements.js');
    assert.match(elements, /static noteTagsCount\(projectManager\)/);
    for (const file of ['DatabaseSkillEditor.js', 'DatabaseItemEditor.js']) assert.match(read('database', file), /tagsCount \? \w+\.note : ''/, file);
    assert.match(read('database', 'ActionScopes.js'), /'No target\. Only a Common Event effect runs\.'/);
    assert.ok(!read('DatabaseEditorUI.js').includes("tt('(default)')"), 'an empty term is empty in the game');
    assert.match(read('database', 'DatabaseClassEditor.js'), /createSliderControl\(tt\('Acceleration B'\), params\[3\], 3, 1, 100\)/);
    assert.match(read('database', 'DatabaseCharacterCreationEditor.js'), /entry\.name \|\| settings\.actors\.includes\(entry\.id\)/);
});
