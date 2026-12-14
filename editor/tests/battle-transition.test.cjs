'use strict';
// Owner, 2026-12-13: a battle opened with the whole picture sliding off diagonally (RPG Maker's zoom, centred on the
// player) and there was no other choice; shattered glass wanted. Database › System 1 › Battles › Battle transition
// ($dataSystem.rrBattleTransition): Zoom (RPG Maker's, the absence of the key), Shattered glass, Fade to black.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the battle transition is chosen in System 1 and played by the map scene', () => {
    const scenes = read('runtime/reactor_scenes.js'), system = read('editor/src/database/DatabaseSystem1Editor.js');
    assert.match(scenes, /this\._encounterStyle = \["shatter", "fade"\]\.includes\(\$dataSystem && \$dataSystem\.rrBattleTransition\) \? \$dataSystem\.rrBattleTransition : "zoom";/);
    assert.match(scenes, /if \(this\._encounterStyle === "shatter"\) this\.startShatterEffect\(\);/);
    // The shards are the battle's own background picture, taken before they cover it; they go with the map's scene.
    assert.match(scenes, /Scene_Map\.prototype\.startShatterEffect = function\(\) \{\n    this\.snapForBattleBackground\(\);/);
    assert.match(scenes, /Scene_Map\.prototype\.terminate = function\(\) \{\n    this\.clearShatterEffect\(\);/);
    // RPG Maker's zoom is untouched where nothing is chosen.
    assert.match(scenes, /if \(this\._encounterEffectDuration > 0 && this\._encounterStyle && this\._encounterStyle !== "zoom"\) \{/);
    assert.match(system, /options\(\[\['zoom', 'Zoom \(RPG Maker\)'\], \['shatter', 'Shattered glass'\], \['fade', 'Fade to black'\]\]/);
    assert.match(system, /if \(event\.target\.value === 'zoom'\) delete system\.rrBattleTransition; else system\.rrBattleTransition = event\.target\.value;/);
});
