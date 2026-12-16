/**
 * Enemy items: the game's side run on the shipped objects (fightWorld), and the
 * editor's model, command, forecast and reference discovery. Off by default,
 * so a project that never turns it on plays as before.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const { fightWorld } = require('./helpers/fight-world.cjs');
const Features = require('../src/ReactorFeatures.js');
const RREnemyItems = require('../src/database/EnemyItemsWindow.js');
const EnemyItemsCommandEditor = require('../src/event/commands/EnemyItemsCommandEditor.js');
const Forecast = require('../src/utils/EnemyActionForecast.js');
const DatabaseReferenceFinder = require('../src/database/DatabaseReferenceFinder.js');

const featuresSource = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_features.js'), 'utf8');

const item = (id, name, extra = {}) => Object.assign({
    id, name, animationId: 0, consumable: true, damage: { critical: false, elementId: 0, formula: '0', type: 0, variance: 0 },
    description: '', effects: [], hitType: 0, iconIndex: 0, itypeId: 1, note: '', occasion: 0, price: 0, repeats: 1, scope: 11,
    speed: 0, successRate: 100, tpGain: 0
}, extra);
const POTION = item(1, 'Potion');
const KEY = item(2, 'Whistle', { consumable: false });
const TENT = item(3, 'Tent', { occasion: 2 });
const row = (extra = {}) => Object.assign({ skillId: 0, rating: 5, conditionType: 0, conditionParam1: 0, conditionParam2: 0 }, extra);

function world({ on = true } = {}) {
    const w = fightWorld({ prepare: ctx => vm.runInContext(featuresSource, ctx) });
    w.$dataItems[1] = POTION;
    w.$dataItems[2] = KEY;
    w.$dataItems[3] = TENT;
    w.$dataSystem.rrFeatures = on ? { enemyItems: true } : {};
    w.$dataEnemies[1].rrItems = [{ itemId: 1, count: 2 }, { itemId: 2, count: 1 }, { itemId: 1, count: 1 }];
    return w;
}
const spawn = (w, id = 1) => new w.Game_Enemy(id, 0, 0);
// In a battle: an action finds its subject through the troop, and a battle-only skill is usable.
const fielded = (w, id = 1) => { const enemy = spawn(w, id); w.$gameTroop._enemies = [enemy]; w.$gameParty._inBattle = true; return enemy; };
const partyCount = (w, object) => w.$gameParty.numItems(object);

test('the feature is registered in both tables, off by default', () => {
    const record = Features.FEATURES.find(f => f.id === 'enemyItems');
    assert.ok(record, 'registered');
    assert.equal(record.default, false);
    assert.equal(record.flag, 'rrFeatures.enemyItems');
    assert.ok(!record.pending, 'finished, so the page lists it');
    assert.equal(Features.on('enemyItems', {}), false);
    assert.equal(Features.on('enemyItems', { rrFeatures: { enemyItems: true } }), true);
    assert.match(featuresSource, /enemyItems: \["rrFeatures\.enemyItems", false\]/);
});

test('off: an enemy holds nothing, an item row is never valid, and items are the party\'s', () => {
    const w = world({ on: false });
    const enemy = spawn(w);
    assert.equal(enemy.numItems(POTION), 0);
    assert.equal(enemy.gainItem(POTION, 3), 0);
    assert.equal(enemy.rrOwnItemCount(POTION), null, 'the party\'s bag, as before');
    assert.equal(enemy.rrPatternItem(row({ rrItemId: 1 })), null);
    assert.equal(enemy.isActionValid(row({ rrItemId: 1 })), false);
    w.$gameParty.gainItem(POTION, 1);
    assert.equal(enemy.hasItemStock(POTION), true);
    enemy.consumeItem(POTION);
    assert.equal(partyCount(w, POTION), 0, 'taken from the party, as before');
    assert.equal(w.$dataEnemies[1].rrItems.length, 3, 'data untouched');
});

test('on: the stock is the authored rows added up, and each enemy has its own', () => {
    const w = world();
    const a = spawn(w), b = spawn(w);
    assert.equal(a.numItems(POTION), 3, 'two rows of the same item add up');
    assert.equal(a.numItems(KEY), 1);
    assert.equal(a.numItems(TENT), 0);
    assert.equal(a.hasItem(POTION), true);
    assert.equal(a.gainItem(POTION, -1), 2);
    assert.equal(b.numItems(POTION), 3, 'another enemy is not affected');
    assert.equal(spawn(w, 2).numItems(POTION), 0, 'an enemy with no rows carries nothing');
    assert.equal(a.gainItem(POTION, -50), 0, 'never below zero');
    assert.equal(a.gainItem(POTION, 1e9), w.Game_Enemy.RR_MAX_ITEMS, 'capped');
    assert.equal(a.gainItem({ id: 1 }, 1), 0, 'not a database item');
    assert.deepEqual(w.$dataEnemies[1].rrItems, [{ itemId: 1, count: 2 }, { itemId: 2, count: 1 }, { itemId: 1, count: 1 }], 'the database rows do not change');
});

test('on: using an item takes one from the enemy and never from the party', () => {
    const w = world();
    const enemy = spawn(w);
    w.$gameParty.gainItem(POTION, 5);
    assert.equal(enemy.canUse(POTION), true);
    enemy.useItem(POTION);
    assert.equal(enemy.numItems(POTION), 2);
    assert.equal(partyCount(w, POTION), 5, 'the party keeps its own');
    enemy.useItem(KEY);
    assert.equal(enemy.numItems(KEY), 1, 'only a consumable is used up');
    enemy.gainItem(POTION, -2);
    assert.equal(enemy.canUse(POTION), false, 'run out, though the party has some');
    assert.equal(enemy.canUse(TENT), false, 'not carried');
    enemy.gainItem(TENT, 1);
    w.$gameParty._inBattle = true;
    assert.equal(enemy.canUse(TENT), false, 'a menu-only item is still not usable in battle');
});

test('on: an actor still uses the party\'s bag', () => {
    const w = world();
    const actor = w.$gameParty.members()[0];
    assert.equal(actor.rrOwnItemCount(POTION), null);
    w.$gameParty.gainItem(POTION, 1);
    assert.equal(actor.hasItemStock(POTION), true);
    actor.consumeItem(POTION);
    assert.equal(partyCount(w, POTION), 0);
    assert.equal(actor.hasItemStock(POTION), false);
});

test('an item row is valid while the enemy carries the item, and becomes an item action', () => {
    const w = world();
    const enemy = fielded(w);
    const potion = row({ rrItemId: 1 });
    assert.equal(enemy.rrPatternItem(potion), POTION);
    assert.equal(enemy.rrPatternObject(potion), POTION);
    assert.equal(enemy.rrPatternItem(row({ skillId: 1, rrItemId: 1 })), null, 'a row with a skill is a skill row');
    assert.equal(enemy.rrPatternItem(row({ rrItemId: 99 })), null, 'no such item');
    assert.equal(enemy.isActionValid(potion), true);
    assert.equal(enemy.isActionValid(row({ rrItemId: 3 })), false, 'not carried');
    assert.equal(enemy.isActionValid(row({ rrItemId: 1, conditionType: 6, conditionParam1: 1 })), false, 'its condition still decides');

    const action = new w.Game_Action(enemy);
    action.setEnemyAction(potion);
    assert.equal(action.isItem(), true);
    assert.equal(action.item(), POTION);
    action.setEnemyAction(row({ skillId: 1 }));
    assert.equal(action.isSkill(), true);
    assert.equal(action.item(), w.$dataSkills[1]);

    enemy.gainItem(POTION, -3);
    assert.equal(enemy.isActionValid(potion), false, 'run out');
});

test('makeActions chooses an item row, and a Target State condition reads the item\'s scope', () => {
    const w = world();
    w.$dataEnemies[1].actions = [row({ rrItemId: 1, rating: 9 }), row({ skillId: 1, rating: 5 })];
    const enemy = fielded(w);
    enemy.makeActions();
    assert.equal(enemy.action(0).item(), POTION, 'the higher rating wins while it is carried');
    enemy.gainItem(POTION, -3);
    enemy.makeActions();
    assert.equal(enemy.action(0).item(), w.$dataSkills[1], 'run out: the next row');
    assert.deepEqual(Array.from(enemy.actionTargetCandidates(row({ rrItemId: 1 }))), [enemy], 'scope 11 is the user');
    assert.deepEqual(Array.from(enemy.actionTargetCandidates(row({ rrItemId: 3 }))), [enemy], 'read from the database item, carried or not');
    assert.deepEqual(Array.from(enemy.actionTargetCandidates(row({ rrItemId: 99 }))), []);
});

test('the stock survives save and load, Transform reads the new enemy, and a plugin can replace the source', () => {
    const w = world();
    const saved = vm.runInContext(`(() => {
        const enemy = new Game_Enemy(1, 0, 0);
        enemy.gainItem($dataItems[1], -1);
        const copy = JsonEx.parse(JsonEx.stringify(enemy));
        const old = JsonEx.parse(JsonEx.stringify(new Game_Enemy(1, 0, 0)));
        delete old._rrItems;
        return { copy, old };
    })()`, w);
    assert.equal(saved.copy.numItems(POTION), 2);
    assert.equal(saved.old.numItems(POTION), 3, 'an enemy from an older save reads its rows');

    const enemy = spawn(w);
    enemy.gainItem(POTION, -1);
    enemy.transform(2);
    assert.equal(enemy.numItems(POTION), 0, 'the new enemy carries none');
    enemy.transform(1);
    assert.equal(enemy.numItems(POTION), 3, 'read again from the rows');

    w.Game_Enemy.prototype.rrItemSource = () => [{ itemId: 3, count: 4 }, null, { itemId: 0, count: 2 }, { itemId: 1, count: 0 }];
    const other = spawn(w);
    assert.equal(other.numItems(TENT), 4);
    assert.equal(other.numItems(POTION), 0);
    w.Game_Enemy.prototype.rrItemSource = () => undefined;
    assert.equal(spawn(w).numItems(POTION), 0, 'no list means nothing carried');
});

test('the Change Enemy Items command changes one member and ignores what is invalid', () => {
    const w = world();
    const a = spawn(w), b = spawn(w);
    w.$gameTroop._enemies = [a, b];
    const call = args => w.PluginManager.callCommand({}, 'RPGReactor', 'ChangeEnemyItems', args);
    call({ enemyIndex: '1', itemId: '3', amount: '2' });
    assert.equal(b.numItems(TENT), 2);
    assert.equal(a.numItems(TENT), 0);
    call({ enemyIndex: '0', itemId: '1', amount: '-2' });
    assert.equal(a.numItems(POTION), 1);
    for (const bad of [{ enemyIndex: '7', itemId: '1', amount: '1' }, { enemyIndex: '0', itemId: '99', amount: '1' }, { enemyIndex: '0', itemId: '1', amount: '' }]) {
        call(bad);
        assert.equal(a.numItems(POTION), 1, JSON.stringify(bad));
    }
});

test('the shim carries item rows through a plugin that replaced the pattern methods', () => {
    const w = world();
    assert.equal(w.Game_Enemy.installItemPatternShim(), false, 'the engine\'s own methods need no wrapper');

    // What a battle plugin commonly does: replace the setter outright, and
    // wrap the validity check with a lookup in $dataSkills.
    vm.runInContext(`(() => {
        const valid = Game_Enemy.prototype.isActionValid;
        Game_Enemy.prototype.isActionValid = function(action) {
            return valid.call(this, action) && !!$dataSkills[action.skillId];
        };
        Game_Action.prototype.setEnemyAction = function(action) {
            if (action) this.setSkill(action.skillId); else this.clear();
        };
    })()`, w);
    const enemy = fielded(w);
    const potion = row({ rrItemId: 1 });
    assert.equal(enemy.isActionValid(potion), false, 'the plugin drops the row');

    assert.equal(w.Game_Enemy.installItemPatternShim(), true);
    assert.equal(w.Game_Enemy.installItemPatternShim(), false, 'a second boot does not wrap twice');
    assert.equal(enemy.isActionValid(potion), true);
    assert.equal(enemy.isActionValid(row({ rrItemId: 3 })), false, 'still only what it carries');
    assert.equal(enemy.isActionValid(row({ skillId: 1 })), true, 'a skill row goes to the plugin');
    const action = new w.Game_Action(enemy);
    action.setEnemyAction(potion);
    assert.equal(action.item(), POTION);
    action.setEnemyAction(row({ skillId: 1 }));
    assert.equal(action.item(), w.$dataSkills[1]);
    action.setEnemyAction(null);
    assert.equal(action.item(), null);

    const off = world({ on: false });
    vm.runInContext('Game_Action.prototype.setEnemyAction = function(action) { if (action) this.setSkill(action.skillId); else this.clear(); };', off);
    off.Game_Enemy.installItemPatternShim();
    const plain = new off.Game_Action(fielded(off));
    plain.setEnemyAction(potion);
    assert.equal(plain.item(), null, 'off, the row goes to the plugin as it is');
});

test('a wrapper a plugin puts on the base consumeItem still runs for an enemy', () => {
    const w = world();
    vm.runInContext(`(() => {
        const consume = Game_Battler.prototype.consumeItem;
        globalThis.waived = 0;
        Game_Battler.prototype.consumeItem = function(item) {
            if (this._free) { globalThis.waived++; return; }
            consume.call(this, item);
        };
    })()`, w);
    const enemy = spawn(w);
    enemy._free = true;
    enemy.useItem(POTION);
    assert.equal(w.waived, 1);
    assert.equal(enemy.numItems(POTION), 3, 'the wrapper waived the cost');
    enemy._free = false;
    enemy.useItem(POTION);
    assert.equal(enemy.numItems(POTION), 2);
});

// ---- the editor ----

const database = () => ({
    getSystem: () => ({ rrFeatures: { enemyItems: true } }),
    getItems: () => [null, POTION, KEY, TENT, item(4, '')]
});

test('the model reads, adds up and stores an enemy\'s rows', () => {
    const enemy = { id: 1, rrItems: [{ itemId: 1, count: 2 }, null, { itemId: '2', count: '1' }, { itemId: 1, count: 1 }, { itemId: 0, count: 5 }] };
    assert.deepEqual(RREnemyItems.rows(enemy), [{ itemId: 1, count: 2 }, { itemId: 2, count: 1 }, { itemId: 1, count: 1 }, { itemId: 0, count: 5 }]);
    assert.deepEqual([...RREnemyItems.stock(enemy)], [[1, 3], [2, 1]]);
    assert.equal(RREnemyItems.summary(enemy, database()), 'Potion ×3, Whistle ×1');
    assert.equal(RREnemyItems.summary({ id: 2 }, database()), 'No items carried');
    RREnemyItems.store(enemy, [{ itemId: 3, count: 99999 }, { itemId: 0, count: 1 }, { itemId: 2, count: 0 }]);
    assert.deepEqual(enemy.rrItems, [{ itemId: 3, count: RREnemyItems.MAX_COUNT }]);
    RREnemyItems.store(enemy, []);
    assert.ok(!('rrItems' in enemy), 'an enemy left with none loses the field');
    assert.deepEqual(RREnemyItems.choices(database()).map(entry => entry.id), [1, 2, 3], 'a nameless entry is a separator');
    assert.equal(RREnemyItems.itemName(9, database()), 'Item #9');
    assert.equal(RREnemyItems.patternItemId({ skillId: 0, rrItemId: 3 }), 3);
    assert.equal(RREnemyItems.patternItemId({ skillId: 2, rrItemId: 3 }), 0);
    assert.equal(RREnemyItems.patternItemId({ skillId: 0 }), 0);
});

test('the command saves as a plugin command and reads as one line', () => {
    const command = EnemyItemsCommandEditor.build({ enemyIndex: 2, itemId: '1', amount: 3 }, 2);
    assert.deepEqual(command, { code: 357, indent: 2, parameters: ['RPGReactor', 'ChangeEnemyItems', 'Change Enemy Items',
        { enemyIndex: '2', itemId: '1', amount: '3' }] });
    assert.equal(EnemyItemsCommandEditor.summary(command.parameters[3], database()), '#3, Potion +3');
    const taken = EnemyItemsCommandEditor.build({ enemyIndex: -1, itemId: 9, amount: -1e9 });
    assert.deepEqual(taken.parameters[3], { enemyIndex: '0', itemId: '9', amount: '-9999' });
    assert.equal(EnemyItemsCommandEditor.summary(taken.parameters[3], database()), '#1, #9 -9999');
    assert.equal(EnemyItemsCommandEditor.supports('ChangeEnemyItems'), true);
    assert.equal(EnemyItemsCommandEditor.supports('ChangeEnemyEquipment'), false);
});

test('the forecast resolves an item row to a carried item, and reports one that is not carried', () => {
    const skills = [null, { id: 1, name: 'Attack', occasion: 1, mpCost: 0, tpCost: 0, scope: 1 }];
    const enemy = { id: 1, params: [100, 0], actions: [row({ rrItemId: 1, rating: 5 }), row({ rrItemId: 3, rating: 5 }), row({ skillId: 1, rating: 5 })] };
    const rules = Forecast.rules([]);
    const carried = Forecast.objectIndex(skills, [null, POTION, KEY, TENT], [1]);
    assert.equal(Forecast.objectOf(carried, enemy.actions[0]), POTION);
    assert.equal(Forecast.objectOf(carried, enemy.actions[1]), undefined);
    assert.equal(Forecast.objectOf(carried, enemy.actions[2]), skills[1]);
    const audit = Forecast.audit(enemy, carried, rules);
    assert.deepEqual(audit.dead.map(entry => `${entry.index}:${entry.reason}`), ['1:no-item']);
    const valid = Forecast.validActions(enemy, carried, { turn: 1, hpRate: 1, mp: 0, tp: 0, partyLevel: 1, userStates: new Set(), targetStates: new Set(), switches: new Set() });
    assert.deepEqual(valid.map(entry => entry.index), [0, 2]);
    // With the feature off the page passes the plain skill list: an item row has no skill.
    assert.deepEqual(Forecast.audit(enemy, skills, rules).dead.map(entry => `${entry.index}:${entry.reason}`), ['0:no-item', '1:no-item']);
});

test('carried items and item rows are found as references', () => {
    const finder = new DatabaseReferenceFinder({ data: {
        items: [null, { id: 1, name: 'Potion' }, { id: 2, name: 'Whistle' }],
        skills: [null, { id: 1, name: 'Attack' }],
        enemies: [null, { id: 4, name: 'Ogre', traits: [], dropItems: [], rrItems: [{ itemId: 1, count: 2 }, { itemId: 0, count: 1 }],
            actions: [row({ rrItemId: 2 }), row({ skillId: 1, rrItemId: 2 })] }]
    } });
    const found = (type, id) => finder.findReferences(type, id).map(r => `${r.type}#${r.id} ${r.where}`);
    assert.deepEqual(found('items', 1), ['enemies#4 Items']);
    assert.deepEqual(found('items', 2), ['enemies#4 Action Patterns'], 'the row with a skill is a skill row');
    assert.deepEqual(found('skills', 1), ['enemies#4 Action Patterns']);
});

test('the editor asks the registry before showing items, in the page and the picker', () => {
    const read = rel => fs.readFileSync(path.join(editorRoot, 'src', rel), 'utf8');
    assert.match(read('database/EnemyItemsWindow.js'), /features\.on\('enemyItems', /);
    assert.match(read('database/DatabaseEnemyEditor.js'), /RREnemyItems\.on\(this\.databaseManager\)/);
    assert.match(read('event/EventCommandPicker.js'), /reactor: 'ChangeEnemyItems', feature: 'enemyItems'/);
    const index = fs.readFileSync(path.join(editorRoot, 'index.html'), 'utf8');
    assert.ok(index.indexOf('EnemyItemsWindow.js') < index.indexOf('DatabaseEnemyEditor.js'));
    assert.match(index, /EnemyItemsCommandEditor\.js/);
});

test('the boot installs the shim after every plugin has loaded', () => {
    const scenes = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_scenes.js'), 'utf8');
    const start = scenes.indexOf('Scene_Boot.prototype.start = function');
    assert.match(scenes.slice(start, start + 800), /Game_Enemy\.installItemPatternShim\(\);/);
});

test('a battle on the map uses an item row\'s item, not an attack in its place', () => {
    const w = world();
    w.$dataEnemies[1].actions = [row({ rrItemId: 1, rating: 9 })];
    const enemy = fielded(w);
    const action = w.Game_Fight.prototype.chooseAction.call({}, enemy);
    assert.equal(action.item(), POTION, 'the potion, from its own stock');

    const off = world({ on: false });
    off.$dataEnemies[1].actions = [row({ rrItemId: 1, rating: 9 })];
    const plain = off.Game_Fight.prototype.chooseAction.call({}, fielded(off));
    assert.equal(plain.isAttack(), true, 'off, a row with no skill leaves the attack, as before');
});

// ---- Used Up, Drops Left and added drop slots ----

test('Used Up: Never keeps a carried item however often it is used, Always uses up a non-consumable', () => {
    const w = world();
    w.$dataEnemies[1].rrItems = [{ itemId: 1, count: 1, consume: 'never' }, { itemId: 2, count: 2, consume: 'always' }, { itemId: 3, count: 1 }];
    const enemy = spawn(w);
    for (let i = 0; i < 5; i++) enemy.useItem(POTION);
    assert.equal(enemy.numItems(POTION), 1, 'never used up');
    assert.equal(enemy.canUse(POTION), true);
    enemy.useItem(KEY);
    assert.equal(enemy.numItems(KEY), 1, 'a non-consumable that is used up anyway');
    enemy.useItem(TENT);
    assert.equal(enemy.numItems(TENT), 0, 'no setting: the Consumable box decides');
    enemy.gainItem(POTION, -1);
    assert.equal(enemy.canUse(POTION), false, 'something else took it away: no more uses');
    assert.equal(enemy.rrItemUsedUp({ id: 1 }), false, 'not a database item');

    const actor = w.$gameParty.members()[0];
    w.$gameParty.gainItem(POTION, 2);
    actor.useItem(POTION);
    assert.equal(partyCount(w, POTION), 1, 'an actor follows the party\'s rule');
});

test('Used Up: the first row naming an item that sets it decides; a plugin source is read the same way', () => {
    const w = world();
    w.$dataEnemies[1].rrItems = [{ itemId: 1, count: 1 }, { itemId: 1, count: 1, consume: 'never' }, { itemId: 1, count: 1, consume: 'always', dropsLeft: true }];
    const enemy = spawn(w);
    assert.deepEqual(JSON.parse(JSON.stringify(enemy.rrItemSettings(POTION))), { consume: 'never', dropsLeft: true });
    assert.deepEqual(JSON.parse(JSON.stringify(enemy.rrItemSettings(KEY))), { consume: '', dropsLeft: false });
    w.$dataEnemies[1].rrItems = [{ itemId: 1, count: 1, consume: 'sometimes' }];
    assert.equal(spawn(w).rrItemUsedUp(POTION), true, 'an unknown setting is the item\'s own rule');
    w.Game_Enemy.prototype.rrItemSource = () => [{ itemId: 1, count: 1, consume: 'never' }];
    const other = spawn(w);
    other.useItem(POTION);
    assert.equal(other.numItems(POTION), 1);
});

test('a plugin wrapping the base consumeItem still decides before the Used Up rule', () => {
    const w = world();
    w.$dataEnemies[1].rrItems = [{ itemId: 2, count: 1, consume: 'always' }];
    const enemy = spawn(w);
    vm.runInContext(`(() => {
        const consume = Game_Battler.prototype.consumeItem;
        Game_Battler.prototype.consumeItem = function(item) { if (!this._free) consume.call(this, item); };
    })()`, w);
    enemy._free = true;
    enemy.useItem(KEY);
    assert.equal(enemy.numItems(KEY), 1);
    enemy._free = false;
    enemy.useItem(KEY);
    assert.equal(enemy.numItems(KEY), 0);
});

test('Drops Left: what is still held drops after the rolled slots, and nothing with the feature off', () => {
    const w = world();
    w.$dataEnemies[1].rrItems = [{ itemId: 1, count: 3, dropsLeft: true }, { itemId: 3, count: 2 }, { itemId: 2, count: 1, consume: 'never', dropsLeft: true }];
    const enemy = spawn(w);
    enemy.useItem(POTION);
    const names = list => Array.from(list, entry => entry.name);
    // Slot 1 of the Slime always drops a Potion.
    assert.deepEqual(names(enemy.makeDropItems()), ['Potion', 'Potion', 'Potion', 'Whistle'], 'the slot, then two Potions left and the Whistle');
    enemy.gainItem(POTION, -2);
    enemy.gainItem(KEY, -1);
    assert.deepEqual(names(enemy.makeDropItems()), ['Potion'], 'run out, or taken: nothing left to drop');
    assert.deepEqual(names(w.$gameTroop.makeDropItems.call({ deadMembers: () => [enemy] })), ['Potion']);

    const off = world({ on: false });
    off.$dataEnemies[1].rrItems = [{ itemId: 1, count: 3, dropsLeft: true }];
    assert.deepEqual(names(spawn(off).makeDropItems()), ['Potion'], 'off: only the drop slots');
});

test('every drop slot is rolled, past RPG Maker MZ\'s three', () => {
    const w = world({ on: false });
    w.$dataEnemies[1].dropItems = [
        { kind: 0, dataId: 1, denominator: 1 }, { kind: 0, dataId: 1, denominator: 1 }, { kind: 0, dataId: 1, denominator: 1 },
        { kind: 1, dataId: 3, denominator: 1 }, { kind: 1, dataId: 2, denominator: 1 }];
    assert.deepEqual(Array.from(spawn(w).makeDropItems(), entry => entry.name), ['Tent', 'Whistle']);
});

test('the model keeps Used Up and Drops Left, and stores one row per item', () => {
    const enemy = { id: 1, rrItems: [{ itemId: 1, count: 1, consume: 'never', dropsLeft: true }, { itemId: 2, count: 1, consume: 'bogus', dropsLeft: 'yes' }] };
    assert.deepEqual(RREnemyItems.rows(enemy), [{ itemId: 1, count: 1, consume: 'never', dropsLeft: true }, { itemId: 2, count: 1 }]);
    RREnemyItems.store(enemy, [
        { itemId: 1, count: 2 }, { itemId: 3, count: 1, dropsLeft: true }, { itemId: 1, count: 3, consume: 'always' },
        { itemId: 1, count: 1, consume: 'never', dropsLeft: true }, { itemId: 3, count: 9999 }, { itemId: 2, count: 0, consume: 'never' }]);
    assert.deepEqual(enemy.rrItems, [
        { itemId: 1, count: 6, consume: 'always', dropsLeft: true },
        { itemId: 3, count: RREnemyItems.MAX_COUNT, dropsLeft: true }]);
    assert.deepEqual(Object.keys(enemy.rrItems[0]), ['itemId', 'count', 'consume', 'dropsLeft'], 'keys in a fixed order');
    assert.deepEqual([...RREnemyItems.stock(enemy)], [[1, 6], [3, RREnemyItems.MAX_COUNT]]);
});

test('the Enemies page lists every drop slot and can remove only an added one', () => {
    const source = fs.readFileSync(path.join(editorRoot, 'src', 'database', 'DatabaseEnemyEditor.js'), 'utf8');
    const names = require('./helpers/param-names.cjs').paramNamesSource();
    const enemy = { id: 1, params: [1, 0, 0, 0, 0, 0, 0, 0], dropItems: [{ kind: 1, dataId: 1, denominator: 2 }] };
    const context = { window: {}, console: { log() {}, debug() {} }, require, DatabaseTraitEditor: class {},
        rrEscapeHtml: require(path.join(editorRoot, 'src', 'utils', 'HtmlEscape.js')) };
    const Editor = vm.runInNewContext(`${names}\n${source}\n;DatabaseEnemyEditor;`, context);
    let refreshed = 0;
    const editor = new Editor({ getStates: () => [], getSkills: () => [], getSystem: () => ({ switches: [] }),
        getItems: () => [null, { id: 1, name: 'Potion' }], getWeapons: () => [], getArmors: () => [],
        getEnemy: () => enemy, updateEnemy() {} }, null, null, null);
    editor.refreshEnemyDetail = () => { refreshed++; };
    const count = html => (html.match(/data-drop-field="kind"/g) || []).length;
    assert.equal(count(editor.buildDropItemsHTML(enemy)), 3, 'filled up to three');
    assert.equal((editor.buildDropItemsHTML(enemy).match(/enemy-drop-remove/g) || []).length, 0, 'the three cannot be removed');

    // The buttons, on a stand-in for the section.
    const handlers = {};
    const button = key => ({ dataset: { slot: key }, addEventListener: (type, fn) => { handlers[key] = fn; } });
    const section = { querySelector: () => button('add'), querySelectorAll: () => [button('3'), button('1')] };
    editor.setupDropSlotButtons(section, enemy);
    handlers.add();
    handlers.add();
    assert.equal(enemy.dropItems.length, 5);
    assert.equal(JSON.stringify(enemy.dropItems[4]), JSON.stringify({ kind: 0, dataId: 1, denominator: 1 }));
    const html = editor.buildDropItemsHTML(enemy);
    assert.equal(count(html), 5);
    assert.deepEqual((html.match(/enemy-drop-remove" data-slot="(\d+)"/g) || []).map(m => m.match(/\d+/)[0]), ['3', '4']);
    enemy.dropItems[3].kind = 1;
    handlers['3']();
    assert.equal(enemy.dropItems.length, 4);
    assert.equal(enemy.dropItems[3].kind, 0, 'the slot after it moved up');
    handlers['1']();
    assert.equal(enemy.dropItems.length, 4, 'one of the three is never removed');
    assert.equal(refreshed, 3);
});
