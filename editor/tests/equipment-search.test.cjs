'use strict';
// Owner, 2026-12-13: some equipment lists could be searched and some not; every one should be, a game can have hundreds
// of weapons and armors. The themed dropdown shows its search box past 15 entries, or always when the list asks
// (SelectThemingShim: data-rr-search="always"): Fleagus's Weapon (15) and Head (14) had none, Body (20) had one.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');

test('every equipment, weapon and armor list asks for its search box', () => {
    assert.match(read('src/utils/SelectThemingShim.js'), /selectEl\.dataset\.rrSearch === 'always'/);
    assert.match(read('src/database/DatabaseActorEditor.js'), /<select class="database-field-value equipment-select" data-rr-search="always"/, 'Actors › Equipment');
    assert.match(read('src/database/DatabaseVehicleEditor.js'), /<select class="vehicle-equip" data-slot="\$\{index\}" data-rr-search="always">/, 'Vehicles › Equipment');
    assert.match(read('src/database/BattleTestConfigModal.js'), /select\.dataset\.rrSearch = 'always';/, 'Battle Test');
    assert.match(read('src/event/commands/ChangeEquipmentEditor.js'), /equipSelect\.dataset\.rrSearch = 'always';/, 'Change Equipment');
    assert.match(read('src/event/commands/ChangeWeaponsEditor.js'), /weaponSelect\.dataset\.rrSearch = 'always';/, 'Change Weapons');
    assert.match(read('src/event/commands/ChangeArmorsEditor.js'), /armorSelect\.dataset\.rrSearch = 'always';/, 'Change Armors');
    assert.match(read('src/database/DatabaseEnemyEditor.js'), /<select class="database-field-value" data-rr-search="always"[^>]*\n\s*data-field="dropItems" data-drop-index="\$\{i\}" data-drop-field="dataId"/, 'Enemies › drop item');
    assert.match(read('src/database/DatabaseQuestEditor.js'), /quest-give-id" data-rr-search="always"/, 'Quests › reward');
});
