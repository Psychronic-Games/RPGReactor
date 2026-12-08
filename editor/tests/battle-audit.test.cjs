// What the battle modes and vehicles audit of 2026-12-03 fixed, one test per join that was wrong.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const runtime = name => fs.readFileSync(path.join(editorRoot, '..', 'runtime', name), 'utf8');
const read = (...parts) => fs.readFileSync(path.join(editorRoot, 'src', ...parts), 'utf8');

test('Action: a character the stage holds takes no step of its own', () => {
    const stage = runtime('reactor_fight_stage.js');
    const from = stage.indexOf('        const isMoving = proto.isMoving;');
    const block = stage.slice(from, stage.indexOf('        // On a flat map the lift is drawn here', from));
    const proto = { moveStraight(d) { this.steps.push(d); }, moveDiagonally(h, v) { this.steps.push([h, v]); }, isMoving() { return true; }, setMovementSuccess(ok) { this.ok = ok; } };
    new Function('proto', block)(proto);
    const held = Object.assign(Object.create(proto), { _rrStage: {}, steps: [] });
    held.moveStraight(6);
    held.moveDiagonally(6, 2);
    assert.deepEqual(held.steps, [], 'the player crossed the map during a blow that played on them');
    assert.equal(held.ok, false);
    assert.equal(held.isMoving(), false);
    const free = Object.assign(Object.create(proto), { steps: [] });
    free.moveStraight(4);
    assert.deepEqual(free.steps, [4]);
    assert.match(runtime('reactor_fight_action.js'), /if \(this\._rrStage\) return false;/);
});

test('Action: a waited-for battle is not fast-forwarded, and the player can still jump in it', () => {
    const action = runtime('reactor_fight_action.js');
    assert.match(action, /Scene_Map\.prototype\.isFastForward = function\(\) \{\n\s*if \(live\(\)\) return false;/);
    assert.match(runtime('reactor_physics.js'), /&& \(!\$gameMap\.isEventRunning\(\) \|\| fightWaits\);/);
    assert.match(action, /ai\.isItem = !!item && typeof DataManager !== "undefined" && DataManager\.isItem\(item\);/, 'an enemy\'s item row is its item');
    assert.match(action, /if \(DataManager\.isItem\(item\)\) action\.setItem\(item\.id\); else action\.setSkill\(item\.id\);/);
    assert.match(action, /A\.GUARD_RATE \/ Math\.max\(0\.01, \(target && this\.battler\(target\) && this\.battler\(target\)\.grd\) \|\| 1\)/, 'Guard Effect counts');
    assert.match(action, /if \(standing && standing\.team !== "neutral"\) continue;/, 'a bystander stands in the way of a shot');
    assert.match(action, /if \(!A\._reseating && live\(\)\) \{ A\.reseat\(\(\) => swapOrder\.call\(this, index1, index2\)\); return; \}/, 'Formation keeps each actor in its own body');
});

test('map battles: how they start, end and what they leave', () => {
    const fight = runtime('reactor_fight.js');
    assert.match(fight, /if \(F\.aboardStock\(\)\) return "classic";/, 'aboard the boat, ship or airship the battle is on the battle screen');
    assert.match(fight, /const mode = !F\.mapBattlesOn\(\) \|\| F\.aboardStock\(\) \? "classic" : F\.isMode\(args\.mode\) \? args\.mode : F\.resolveMode\(troopId\);/);
    assert.match(fight, /\$gameFight\._ending = \{ result: decided \? decided\.result : F\.ESCAPE, shown: true, quiet: true \};/, 'a battle already won stays won when its page moves the party on');
    assert.match(fight, /if \(decided && decided\.result === F\.WIN && !decided\.shown\) \{[\s\S]{0,260}F\.giveRewards\(F\.makeRewards\(enemies\)\);/);
    assert.match(fight, /if \(target && !target\.gone && this\.character\(target\) && !this\.character\(target\)\._erased\) return;/, 'a goal unit erased from the map no longer holds the battle');
    assert.match(fight, /if \(!\(options\.move > 0\)\) delete row\.move;/, 'a spawned unit keeps its record\'s Move');
    assert.equal((fight.match(/AudioManager\.playBgm\(F\.battleBgm\(\)\);/g) || []).length, 2, 'the map battle\'s own troop names its music');
    assert.match(fight, /\$gameFight\.isHere\(\) && \$gameFight\.isTactical && \$gameFight\.isTactical\(\)\) return;\n\s*onPlayerWalk\.call\(this\);/, 'the leader\'s steps do not hurt the whole party in a Tactical battle');
    assert.match(fight, /for \(const unit of this\.vehicleUnits\(\)\) \{\n\s*const battler = unit\.defeated \? null : this\.battler\(unit\);\n\s*if \(battler && battler\.isAlive\(\)\) battler\.onTurnEnd\(\);/, 'a vehicle\'s states count down');
    const check = read('utils', 'BattleCheck.js');
    assert.match(check, /command && command\.code === 301/, 'Battle Processing starts the map\'s battle too');
    assert.match(check, /Number\(member\.enemyId\) > 0 && !member\.hidden\);/);
});

test('Tactical: turns, reach and the units that decide for themselves', () => {
    const tactical = runtime('reactor_fight_tactical.js');
    assert.match(tactical, /this\.checkOutcome\(\);\n\s*if \(this\._ending\) \{ this\.finishAct\(\); break; \}\n[^\n]*\n\s*if \(act\.player && this\.beginFacing\(unit, "action"\)\) break;/, 'no facing is asked after the blow that wins');
    assert.match(tactical, /if \(act\.stepped && F\.anyEventStarting\(\)\) act\.locked = true;/, 'a move that set off a map event is not taken back');
    assert.match(tactical, /typeof battler\.weapons === "function" \? battler\.weapons\(\)\[0\] \|\| null : null;/, 'an enemy\'s weapon gives it its reach');
    assert.match(tactical, /if \(typeof battler\.equips === "function"\) \{/);
    assert.match(tactical, /if \(object && DataManager\.isItem\(object\)\) \{[\s\S]{0,420}kind: "item"/, 'an enemy\'s item row is used');
    assert.match(tactical, /const bounds = G\.reachedBounds\(\), reach = Math\.ceil\(ai\.move\);/, 'a deciding unit sees every cell its move and grapple reach');
    assert.match(tactical, /const raiseUnit = Game_Fight\.prototype\.raise;[\s\S]{0,700}this\.freeSpotNear\(character\.x, character\.y, 1, G\.heightOf\(character\)\);/, 'a unit raised where another now stands gets up beside it');
});

test('battle screen and sequences', () => {
    const presentation = runtime('reactor_battle_presentation.js');
    assert.match(presentation, /if\(fallen&&\['hp','mp','tp'\]\.includes\(step\.type\)&&step\.filter!=='dead'\)continue;/, 'a mending step does not raise the dead');
    assert.match(presentation, /if\(!fallen&&battler\.isDead\?\.\(\)&&root\.\$gameParty\?\.inBattle\?\.\(\)\)battler\.performCollapse\?\.\(\);/, 'one felled by a step falls');
    assert.match(presentation, /catch\(error\)\{P\.warn\(error\);player\.cancel\(\);this\._reactorSequence=null;return;\}/, 'a step that throws leaves the action to land as a plain one');
    assert.match(presentation, /this\._reactorUsesBattleRoom=config\?\.type==='room'&&config\.mapId>0;/);
    assert.match(presentation, /if\(spec&&room\.models\.get\(key\)\?\.dissolve&&battler\.isAlive\?\.\(\)\)room\.remove\(key\);/, 'a revived enemy that had dissolved is built anew');
    assert.match(presentation, /scene\._rrLogHidden=step\.operation!=='show';/);
    assert.match(runtime('reactor_scenes.js'), /this\._logWindow\.visible = !this\._helpWindow\.visible && !this\._rrLogHidden;/);
    assert.match(runtime('reactor_battle_events.js'), /for\(const code of \[201,202,206,211,216,217,282,283,284,301\]\)/, 'a room event does not change the map\'s parallax or the player\'s transparency');
    const data = runtime('reactor_battle_data.js');
    assert.match(data, /if \(this\.done\) return;\n\s*const held = this\.held \|\| 0;/, 'a sequence cancelled by what it waited on plays nothing more');
    assert.equal(data, read('battle', 'BattleData.js'), 'the editor\'s and the game\'s copies are one file');
});

test('vehicles', () => {
    const vehicles = runtime('reactor_vehicles.js');
    assert.equal((vehicles.match(/if \(fightHere\(\) && \$gameFight\._air\) return false;/g) || []).length, 2, 'nobody gets out of the craft in the middle of a dogfight');
    assert.match(vehicles, /if \(p\._rrDrive && p\._rrDrive\.air > 0\) return false;\n\s*V\.settle\(\);/, 'an instant get-off does not drop the party from the air');
    assert.match(runtime('reactor_objects_followers.js'), /const riding = follower => !!follower\._rrAboard \|\| !!follower\._rrSeated;/, 'a riding follower counts as gathered');
    const mount = runtime('reactor_vehicles_mount.js');
    assert.match(mount, /M\.afterClassic\(result === 0 \|\| \(result === 2 && !!this\._canLose\)\);/);
    assert.match(mount, /units\.serial = -1; units\.byEvent\.clear\(\); units\.list = \[\];/, 'a loaded game does not keep this session\'s wrecks');
    const drive = runtime('reactor_vehicles_drive.js');
    const from = drive.indexOf('    function tilesPass(ax, ay, bx, by) {');
    const tilesPass = new Function('root', drive.slice(from, drive.indexOf('\n    }\n', from) + 7) + '\nreturn tilesPass;')({
        $gameMap: { isValid: (x, y) => x >= 0 && y >= 0 && x < 10 && y < 10, isPassable: () => false }
    });
    assert.equal(tilesPass(9, 5, 10, 5), true, 'a cell past the edge has no tiles to ask');
    assert.equal(tilesPass(4, 5, 5, 5), false);
});
