'use strict';
// Owner, 2026-12-16, a Classic battle aboard motorcycles: the Motorcycle command's Attack fought with the rider's hand
// weapon; a healing skill on a rider stopped the game in PSYCHRONIC_MegaSkillsMZ ("reading 'type'"); and a carried
// rifle stood beside the one an actor fired. Checked in the game by ~/.cache/rr-tests/crew-skills.cjs and
// rifle-twice.cjs; here, that each fix stays in place.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', file), 'utf8');
const mount = read('reactor_vehicles_mount.js'), presentation = read('reactor_battle_presentation.js');

test('an action the vehicle makes plays no sequence of the rider\'s, and the rider makes no attack motion of its own', () => {
    assert.match(presentation, /P\.sequence=function\(subject,action\)\{[\s\S]{0,400}if\(action\?\._rrVehicleSubject&&!subject\?\._rrVehicleIdentity\)return null;/);
    assert.match(mount, /Game_Actor\.prototype\.performAction = function\(action\) \{\n\s+if \(acting && this === acting\.actor\) return;/);
    assert.match(mount, /Game_Actor\.prototype\.performAttack = function\(\) \{\n\s+if \(acting && this === acting\.actor\) return;/);
});

test('the rider\'s rows are drawn by the runtime over a plugin\'s drawItem, and are shaped as a skill that does nothing', () => {
    assert.match(mount, /M\.wrapDrawItem = function\(\) \{[\s\S]*?if \(typeof drawItem !== "function" \|\| drawItem\.__rrMount\) return;/);
    assert.match(mount, /M\.list = function\(win, actor, vehicle, mode, rider\) \{\n\s+if \(!win\) return;\n\s+if \(vehicle\) M\.wrapDrawItem\(\);/, 'asked again each time a rider\'s list is made');
    const rowLike = /const rowLike = extra => Object\.assign\((\{[^\n]*\n[^\n]*\}), extra\);/.exec(mount);
    assert.ok(rowLike, 'the stand-in rows');
    const shape = Function('return ' + rowLike[1])();
    assert.equal(shape.damage.type, 0, 'what the plugin read');
    assert.equal(shape.mpCost + shape.tpCost, 0);
    assert.deepEqual(shape.effects, []);
    assert.match(mount, /const WHOM_RIDER = rowLike\(\{ rrWhom: "rider" \}\), WHOM_VEHICLE = rowLike\(\{ rrWhom: "vehicle" \}\);/);
});

test('a carried weapon put away while its battler\'s own sequence holds one stays unseen when it is drawn again', () => {
    assert.match(presentation, /const draw=\(entry,p0,rotation,visible=true\)=>\{let p=p0;[\s\S]{0,300}if\(entry\.putAway\)visible=false;/);
    assert.match(presentation, /if\(busy\)\{if\(entry\)entry\.putAway=true;/);
    assert.match(presentation, /if\(entry\)entry\.putAway=false;\n\s+carry\.hidden=false;/);
});

test('the vehicle\'s guns fire as its attack is shown, the action waits for the rounds, and the hit plays as they land', () => {
    // Owner, 2026-12-16: the cannons' shot "looks bugged": fired from invokeAction, the rounds flew after the hit played.
    assert.match(mount, /Window_BattleLog\.prototype\.showAnimation = function\(subject, targets, animationId\) \{[\s\S]{0,700}fired = M\.fireGuns\(room, subject, targets, id\);[\s\S]{0,120}if \(fired\) \{ acting\.fired = true; return; \}/);
    assert.doesNotMatch(mount, /BattleManager\.invokeAction = function\(subject, target\) \{[\s\S]{0,300}M\.fireGuns/, 'no longer fired at the hit');
    assert.match(mount, /return isBusy\.apply\(this, arguments\) \|\| M\.gunsBusy\(this\._reactorRoom\);/);
    assert.match(mount, /if \(bolt\.target && typeof \$gameTemp !== "undefined" && \$gameTemp && \$gameTemp\.requestAnimation\) \$gameTemp\.requestAnimation\(\[bolt\.target\], bolt\.animationId\);/);
    assert.ok(Number(/M\.GUN_FLIGHT = (\d+);/.exec(mount)[1]) >= 12, 'a round is seen crossing the room');
    assert.match(mount, /bolt\.mesh\.updateMatrixWorld\(true\);/, 'bolts update matrixWorld when BattleRoomView disables scene.matrixWorldAutoUpdate');
    assert.match(mount, /f\.mesh\.updateMatrixWorld\(true\);/, 'muzzle and impact flashes update matrixWorld when scene.matrixWorldAutoUpdate is false');
});

test('a crew\'s vehicle is found as the one who rides it: the camera and an animation on it go there', () => {
    assert.match(mount, /if \(sprite \|\| !target \|\| !target\._rrVehicleIdentity\) return sprite;\n\s+const rider = M\.riderOfVehicle\(target\);/);
});

test('a model file renamed in its folder loads the folder\'s model without asking for the old name everywhere', () => {
    // Owner, 2026-12-16: the Reactor room's model renamed; every format in every place was asked for, an error each.
    const models = read('reactor_3d_models.js');
    assert.match(models, /const askable = jobs\.filter\(job => this\.gameFileKnown\(job\.url\) !== false\);\n\s+if \(askable\.length < jobs\.length\) \{ jobs\.length = 0; jobs\.push\(\.\.\.askable\); \}/);
    assert.match(models, /if \(!folderTried\) \{[\s\S]{0,300}this\.pickModelSource\(files\.files, name,/, 'then the folder\'s own model');
});
