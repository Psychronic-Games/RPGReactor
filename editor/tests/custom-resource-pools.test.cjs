/**
 * Custom Extra Resource Pools (System.json rrPools, Skill.rrCosts, runtime battler API,
 * Sprite_Gauge, Window_StatusBase / Window_BattleStatus / Window_SkillList / \PL[id],
 * and Database System 1 + Skill editor wiring).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const repoRoot = path.resolve(editorRoot, '..');
const ResourcePools = require('../src/database/ResourcePools.js');
const ReactorFeatures = require('../src/ReactorFeatures.js');
const { fightWorld } = require('./helpers/fight-world.cjs');
const { createDocument } = require('./helpers/card-dom.cjs');

function loadWorldWithCustomPools(pools = []) {
    const featuresSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_features.js'), 'utf8');
    const w = fightWorld({ prepare: ctx => vm.runInContext(featuresSrc, ctx) });
    w.$dataSystem.rrPools = JSON.parse(JSON.stringify(pools));
    return w;
}

test('ResourcePools CRUD, slug validation, reserved IDs, and skill cost storage', () => {
    assert.equal(ResourcePools.slugifyPoolId('  Rage Meter! '), 'rage_meter_');
    assert.equal(ResourcePools.slugifyPoolId('HP'), '');
    assert.equal(ResourcePools.slugifyPoolId('mp'), '');
    assert.equal(ResourcePools.slugifyPoolId('tp'), '');
    assert.equal(ResourcePools.slugifyPoolId('time'), '');
    assert.equal(ResourcePools.slugifyPoolId('123'), '');

    const system = {};
    assert.deepEqual(ResourcePools.customPools(system), []);

    const rage = ResourcePools.addCustomPool(system, {
        id: 'rage',
        name: 'Rage',
        abbr: 'RG',
        max: { kind: 'fixed', value: 120 },
        start: 'empty',
        regen: { perTurn: -5, percent: false },
        onDamage: 15,
        keepAfterBattle: false,
        show: { battle: true, menu: false }
    });
    assert.equal(rage.id, 'rage');
    assert.equal(rage.max.value, 120);
    assert.equal(system.rrPools.length, 1);

    const stamina = ResourcePools.addCustomPool(system, { name: 'Stamina', start: 'full' });
    assert.equal(stamina.id, 'stamina');
    assert.equal(stamina.start, 'full');
    assert.equal(system.rrPools.length, 2);

    // Duplicate ID on update is rejected.
    assert.equal(ResourcePools.updateCustomPool(system, 1, { id: 'rage' }), null);
    assert.equal(ResourcePools.customPools(system)[1].id, 'stamina');

    // Numeric start percentage is preserved.
    const updated = ResourcePools.updateCustomPool(system, 1, { start: 50, keepAfterBattle: true });
    assert.equal(updated.start, 50);
    assert.equal(updated.keepAfterBattle, true);

    // Skill cost helpers stay clean when zero.
    const skill = { id: 1, mpCost: 0, tpCost: 0 };
    assert.equal(ResourcePools.skillCost(skill, 'rage'), 0);
    ResourcePools.setSkillCost(skill, 'rage', 30);
    ResourcePools.setSkillCost(skill, 'stamina', 20);
    assert.deepEqual(ResourcePools.skillCosts(skill), [
        { pool: 'rage', amount: 30 },
        { pool: 'stamina', amount: 20 }
    ]);
    ResourcePools.setSkillCost(skill, 'rage', 0);
    assert.deepEqual(ResourcePools.skillCosts(skill), [{ pool: 'stamina', amount: 20 }]);
    ResourcePools.setSkillCost(skill, 'stamina', 0);
    assert.equal(Object.hasOwn(skill, 'rrCosts'), false, 'empty rrCosts is removed');

    // Removing all pools removes rrPools from System.json.
    assert.equal(ResourcePools.removeCustomPool(system, 1), true);
    assert.equal(ResourcePools.removeCustomPool(system, 0), true);
    assert.equal(Object.hasOwn(system, 'rrPools'), false, 'empty rrPools is removed');
});

test('battler API handles fixed/param/formula max, start values, classes, enemy note tags, and older saves', () => {
    const w = loadWorldWithCustomPools([
        {
            id: 'rage', name: 'Rage', abbr: 'RG',
            max: { kind: 'fixed', value: 100 },
            start: 'empty', regen: { perTurn: -5, percent: false }, onDamage: 20,
            keepAfterBattle: false, show: { battle: true, menu: false }, classes: []
        },
        {
            id: 'stamina', name: 'Stamina', abbr: 'ST',
            max: { kind: 'param', paramId: 0, rate: 50 },
            start: 'full', regen: { perTurn: 10, percent: true }, onDamage: 0,
            keepAfterBattle: true, show: { battle: true, menu: true }, classes: [1]
        },
        {
            id: 'focus', name: 'Focus', abbr: 'FC',
            max: { kind: 'formula', expr: 'a.level * 10 + 20' },
            start: 50, regen: { perTurn: 0, percent: false }, onDamage: 0,
            keepAfterBattle: false, show: { battle: true, menu: false }, classes: []
        }
    ]);

    const actor = w.$gameActors.actor(1);
    actor._classId = 1;
    assert.equal(actor.hasPool('rage'), true);
    assert.equal(actor.hasPool('stamina'), true);
    assert.equal(actor.hasPool('focus'), true);
    assert.equal(actor.hasPool('unknown'), false);

    // Fixed, param, and formula maxes.
    assert.equal(actor.poolMax('rage'), 100);
    assert.equal(actor.poolMax('stamina'), Math.floor(actor.param(0) * 0.5));
    assert.equal(actor.poolMax('focus'), actor.level * 10 + 20);

    // Simulate an older save where _rrPools did not exist yet.
    delete actor._rrPools;
    assert.equal(actor.pool('rage'), 0);
    assert.equal(actor.pool('stamina'), actor.poolMax('stamina'));
    assert.equal(actor.pool('focus'), Math.floor(actor.poolMax('focus') * 0.5));
    assert.ok(Math.abs(actor.poolRate('focus') - 0.5) < 0.05);

    // Clamping on setPool / gainPool.
    actor.setPool('rage', 250);
    assert.equal(actor.pool('rage'), 100);
    actor.gainPool('rage', -150);
    assert.equal(actor.pool('rage'), 0);

    // Class restriction hides stamina for another class.
    actor._classId = 2;
    assert.equal(actor.hasPool('stamina'), false);
    assert.equal(actor.pool('stamina'), 0);
    actor._classId = 1;

    // Enemy opt-in via <pool id: max> note tag.
    w.$dataEnemies[1] = Object.assign({}, w.$dataEnemies[1], { note: '<pool rage: 60>' });
    const enemy = new w.Game_Enemy(1, 0, 0);
    assert.equal(enemy.hasPool('rage'), true);
    assert.equal(enemy.poolMax('rage'), 60);
    assert.equal(enemy.hasPool('stamina'), false);
    enemy.gainPool('rage', 45);
    assert.equal(enemy.pool('rage'), 45);
});

test('skill costs, battle start/end, regen, onDamage, and recoverAll respect custom pools', () => {
    const w = loadWorldWithCustomPools([
        {
            id: 'rage', name: 'Rage', abbr: 'RG',
            max: { kind: 'fixed', value: 100 },
            start: 'empty', regen: { perTurn: -5, percent: false }, onDamage: 25,
            keepAfterBattle: false, show: { battle: true, menu: false }, classes: []
        },
        {
            id: 'stamina', name: 'Stamina', abbr: 'ST',
            max: { kind: 'fixed', value: 100 },
            start: 'full', regen: { perTurn: 10, percent: true }, onDamage: 0,
            keepAfterBattle: true, show: { battle: true, menu: true }, classes: []
        }
    ]);
    const actor = w.$gameActors.actor(1);
    actor.onBattleStart(false);
    assert.equal(actor.pool('rage'), 0);
    assert.equal(actor.pool('stamina'), 100);

    const skill = { mpCost: 0, tpCost: 0, rrCosts: [{ pool: 'rage', amount: 30 }, { pool: 'stamina', amount: 20 }] };
    assert.equal(actor.canPaySkillCost(skill), false, 'not enough rage');

    // Damage charges rage, zero damage does not.
    actor.onDamage(0);
    assert.equal(actor.pool('rage'), 0);
    actor.onDamage(50);
    actor.onDamage(50);
    assert.equal(actor.pool('rage'), 50);

    assert.equal(actor.canPaySkillCost(skill), true);
    actor.paySkillCost(skill);
    assert.equal(actor.pool('rage'), 20);
    assert.equal(actor.pool('stamina'), 80);

    // Regeneration: rage loses 5 flat, stamina gains 10% (10).
    actor.regenerateAll();
    assert.equal(actor.pool('rage'), 15);
    assert.equal(actor.pool('stamina'), 90);

    // Battle end resets rage (keepAfterBattle=false) but keeps stamina (keepAfterBattle=true).
    actor.onBattleEnd();
    assert.equal(actor.pool('rage'), 0);
    assert.equal(actor.pool('stamina'), 90);

    // Next battle start keeps stamina at 90.
    actor.onBattleStart(false);
    assert.equal(actor.pool('stamina'), 90);

    // Recover all resets pools to their start values.
    actor.recoverAll();
    assert.equal(actor.pool('rage'), 0);
    assert.equal(actor.pool('stamina'), 100);
});

test('Sprite_Gauge, Window_StatusBase, Window_SkillList, and \\PL[id] render custom pools cleanly', () => {
    const pools = [
        {
            id: 'rage', name: 'Rage', abbr: 'RG', color: ['#c0392b', '#e67e22'],
            max: { kind: 'fixed', value: 100 }, start: 'empty',
            regen: { perTurn: 0, percent: false }, onDamage: 0,
            keepAfterBattle: false, show: { battle: true, menu: false }, classes: []
        },
        {
            id: 'stamina', name: 'Stamina', abbr: 'ST', color: ['#27ae60', '#2ecc71'],
            max: { kind: 'fixed', value: 80 }, start: 'full',
            regen: { perTurn: 0, percent: false }, onDamage: 0,
            keepAfterBattle: true, show: { battle: true, menu: true }, classes: []
        }
    ];
    const w = loadWorldWithCustomPools(pools);
    const spritesSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_sprites.js'), 'utf8');
    const windowsSrc = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_windows.js'), 'utf8');

    // Load Sprite_Gauge and Window prototypes into the world VM.
    w.Sprite = function() {};
    w.Sprite.prototype = Object.create(Object.prototype);
    w.TilingSprite = function() {};
    w.TilingSprite.prototype = Object.create(Object.prototype);
    w.ScreenSprite = function() {};
    w.ScreenSprite.prototype = Object.create(Object.prototype);
    w.PIXI = { Container: function() {}, Sprite: function() {}, Graphics: function() {}, Rectangle: function() {} };
    w.Window = function() {};
    w.Window.prototype = Object.create(Object.prototype);
    w.WindowLayer = function() {};
    w.WindowLayer.prototype = Object.create(Object.prototype);
    for (const name of ['Scene_Base', 'Scene_Boot', 'Scene_Title', 'Scene_Map', 'Scene_MenuBase', 'Scene_Menu', 'Scene_ItemBase', 'Scene_Item', 'Scene_Skill', 'Scene_Equip', 'Scene_Status', 'Scene_Options', 'Scene_File', 'Scene_Save', 'Scene_Load', 'Scene_Shop', 'Scene_Battle', 'Scene_GameEnd']) {
        w[name] = function() {};
        w[name].prototype = {};
    }
    w.ColorManager = {
        normalColor: () => '#ffffff',
        systemColor: () => '#88ccff',
        outlineColor: () => '#000000',
        gaugeBackColor: () => '#222222',
        hpGaugeColor1: () => '#e08040',
        hpGaugeColor2: () => '#f0c040',
        mpGaugeColor1: () => '#4080c0',
        mpGaugeColor2: () => '#40c0f0',
        tpGaugeColor1: () => '#00a040',
        tpGaugeColor2: () => '#80e080',
        ctGaugeColor1: () => '#808080',
        ctGaugeColor2: () => '#c0c0c0',
        mpCostColor: () => '#96c8ff',
        tpCostColor: () => '#80ff80'
    };
    w.TextManager = { hpA: 'HP', mpA: 'MP', tpA: 'TP', currencyUnit: 'G' };

    vm.runInContext(spritesSrc, w);
    vm.runInContext(windowsSrc, w);

    const actor = w.$gameActors.actor(1);
    actor.setPool('rage', 40);
    actor.setPool('stamina', 65);

    // Sprite_Gauge for pool:rage
    const gauge = Object.create(w.Sprite_Gauge.prototype);
    gauge._battler = actor;
    gauge._statusType = 'pool:rage';
    assert.equal(gauge.isValid(), true);
    assert.equal(gauge.currentValue(), 40);
    assert.equal(gauge.currentMaxValue(), 100);
    assert.equal(gauge.label(), 'RG');
    assert.equal(gauge.gaugeColor1(), '#c0392b');
    assert.equal(gauge.gaugeColor2(), '#e67e22');

    // Window_StatusBase.placeBasicGauges in battle vs menu
    const placed = [];
    const statusWin = Object.create(w.Window_StatusBase.prototype);
    statusWin.isPoolHidden = () => false;
    statusWin.gaugeLineHeight = () => 24;
    statusWin.placeGauge = (_a, type, _x, y) => placed.push({ type, y });

    w.$gameParty._inBattle = true;
    statusWin.placeBasicGauges(actor, 0, 0);
    assert.ok(placed.some(p => p.type === 'pool:rage'), 'battle shows rage');
    assert.ok(placed.some(p => p.type === 'pool:stamina'), 'battle shows stamina');

    placed.length = 0;
    w.$gameParty._inBattle = false;
    statusWin.placeBasicGauges(actor, 0, 0);
    assert.ok(!placed.some(p => p.type === 'pool:rage'), 'menu hides rage');
    assert.ok(placed.some(p => p.type === 'pool:stamina'), 'menu shows stamina');

    // Window_SkillList.drawSkillCost draws custom pool cost and combined cost
    const drawn = [];
    const skillWin = Object.create(w.Window_SkillList.prototype);
    skillWin._actor = actor;
    skillWin._color = null;
    skillWin.changeTextColor = c => { skillWin._color = c; };
    skillWin.textWidth = t => String(t).length * 8;
    skillWin.drawText = (text, x, y, width, align) => drawn.push({ text: String(text), color: skillWin._color, x, y, width, align });

    skillWin.drawSkillCost({ mpCost: 0, tpCost: 0, rrCosts: [{ pool: 'rage', amount: 30 }] }, 0, 0, 200);
    assert.equal(drawn.length, 1);
    assert.equal(drawn[0].text, '30 RG');
    assert.equal(drawn[0].color, '#c0392b');

    drawn.length = 0;
    skillWin.drawSkillCost({ mpCost: 12, tpCost: 0, rrCosts: [{ pool: 'rage', amount: 30 }] }, 0, 0, 200);
    assert.equal(drawn.length, 2);
    assert.ok(drawn.some(d => d.text === '12' && d.color === '#96c8ff'));
    assert.ok(drawn.some(d => d.text === '30 RG' && d.color === '#c0392b'));

    // \PL[id] and \PL[actorId:id] escape codes
    const baseWin = Object.create(w.Window_Base.prototype);
    w.$gameParty.leader = () => actor;
    w.$gameVariables = { value: () => 0 };
    assert.equal(baseWin.convertEscapeCharacters('Rage=\\PL[rage], Stamina=\\PL[1:stamina]'), 'Rage=40, Stamina=65');

    // When feature is off, \PL[id] is left untouched.
    w.$dataSystem.rrFeatures = { customResourcePools: false };
    assert.equal(baseWin.convertEscapeCharacters('Raw=\\PL[rage]'), 'Raw=\x1bPL[rage]');
});

test('System 1 and Skill editors render and persist custom pools and hide when feature is off', () => {
    const dom = createDocument();
    const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    const ctx = {
        window: dom.window,
        document: dom.document,
        console,
        rrEscapeHtml: escapeHtml,
        ResourcePools,
        ReactorFeatures
    };
    const sys1Src = fs.readFileSync(path.join(editorRoot, 'src/database/DatabaseSystem1Editor.js'), 'utf8');
    const skillSrc = fs.readFileSync(path.join(editorRoot, 'src/database/DatabaseSkillEditor.js'), 'utf8');
    const DatabaseSystem1Editor = vm.runInNewContext(`${sys1Src}\nDatabaseSystem1Editor;`, ctx);
    const DatabaseSkillEditor = vm.runInNewContext(`${skillSrc}\nDatabaseSkillEditor;`, ctx);

    const system = {};
    const host = dom.document.createElement('div');
    const editor = Object.create(DatabaseSystem1Editor.prototype);
    editor.databaseManager = { mutationGeneration: 0 };
    editor.wireExtraResourcePools(host, system, t => t);

    // Add a pool through the UI button.
    const addBtn = host.querySelector('.rr-ep-add');
    assert.ok(addBtn);
    addBtn.click();
    assert.equal(system.rrPools.length, 1);

    // Edit fields and fire change.
    const nameInput = host.querySelector('.rr-ep-name');
    const idInput = host.querySelector('.rr-ep-id');
    const maxInput = host.querySelector('.rr-ep-max');
    const startSelect = host.querySelector('.rr-ep-start');
    nameInput.value = 'Fury';
    idInput.value = 'fury';
    maxInput.value = '150';
    startSelect.value = '50';
    nameInput.dispatchEvent({ type: 'change', bubbles: true });
    assert.equal(system.rrPools[0].name, 'Fury');
    assert.equal(system.rrPools[0].id, 'fury');
    assert.equal(system.rrPools[0].max.value, 150);
    assert.equal(system.rrPools[0].start, 50);

    // Skill editor renders cost input for custom pool.
    const skill = { id: 5, mpCost: 0, tpCost: 0, rrCosts: [{ pool: 'fury', amount: 25 }] };
    const html = DatabaseSkillEditor.customPoolCostsHTML(system, skill, t => t);
    assert.match(html, /Fury Cost/);
    assert.match(html, /data-pool-id="fury"/);
    assert.match(html, /value="25"/);

    // Turning feature off hides both editors.
    system.rrFeatures = { customResourcePools: false };
    assert.equal(DatabaseSkillEditor.customPoolCostsHTML(system, skill, t => t), '');
    const hiddenHost = dom.document.createElement('div');
    editor.wireExtraResourcePools(hiddenHost, system, t => t);
    assert.equal(hiddenHost.style.display, 'none');

    // Re-enable and remove via button.
    delete system.rrFeatures;
    host.querySelector('.rr-ep-remove').click();
    assert.equal(Object.hasOwn(system, 'rrPools'), false);
});
