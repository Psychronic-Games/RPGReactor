// An action sequence is named with its number wherever the editor names one:
// the assignment dropdowns and status on a record's page ("0012: Name", the
// numbers in one column), the sequence header, and Open Sequence selects it in the list.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const read = (...p) => fs.readFileSync(path.resolve(__dirname, '..', ...p), 'utf8');

test('assignments name a sequence with its number and select it when opened', () => {
    const source = read('src', 'battle', 'BattlePresentationEditor.js');
    // Number first, four digits, then the name (owner, 2026-12-13: name-then-number zigzagged down the list).
    assert.match(source, /sequenceName\(id\)\{const s=this\.db\.data\.actionSequences\?\.\[id\];return `\$\{String\(id\)\.padStart\(4,'0'\)\}: \$\{s\?\.name\|\|''\}`\.trim\(\);\}/);
    assert.match(source, /const sequenceLabel=id=>this\.sequenceName\(id\);/);
    // Every sequence picker on a record's page lists them so, the phases and the reactions too.
    assert.equal((source.match(/s\.name\|\|'#'\+s\.id/g) || []).length, 0);
    assert.match(source, /'Sequence: \{name\}',\{name:sequenceLabel\(v\.sequenceId\)\}/);
    assert.match(source, /\.\.\.sequences\.map\(s=>\['sequence:'\+s\.id,sequenceLabel\(s\.id\),true\]\)/);
    assert.match(source, /this\.parent\.showDatabaseDetail\(sequence,'actionSequences'\);this\.parent\._activeDatabaseList\?\.reveal\?\.\(id\);/);
});

test('the sequence header carries the number beside the name', () => {
    assert.match(read('src', 'database', 'DatabaseActionSequenceEditor.js'), /const number=U\.element\('span','rr-sequence-id','#'\+sequence\.id,true\);.*toolbar\.append\(number\);/);
    assert.match(read('css', 'styles.css'), /\.rr-sequence-header > \.rr-sequence-id \{[^}]*font-variant-numeric:tabular-nums/);
    const count = (read('src', 'I18nManager.js').match(/\{"Sequence number": /g) || []).length;
    assert.equal(count, 17);
});

// Owner, 2026-12-13: Elija's Idle was not among the Reactions and Idle Motions choices, while another battler's
// "Fleagus Gustafario — Idle" sequence was; and Elija drew black in the Action Sequences test. The battler's own 3D
// animations (idle and action ones) are listed first, each chosen becoming a motion sequence of its own; the battle
// previews load a model as the game draws it, not in the 3D Models page's studio form.
test('a battler\'s own 3D animations are offered for its reactions, and previews load the game\'s model', () => {
    const source = read('src', 'battle', 'BattlePresentationEditor.js');
    assert.match(source, /\{group:this\.message\('3D Model: \{name\}',\{name:ownModel\.model\}\),options:ownModel\.animations\.map\(a=>\['model:'\+a\.name,a\.name,true\]\)\}/);
    assert.match(source, /\['idle','action'\]\.includes\(a\.trigger\)/);
    assert.match(source, /motion=animation\.idle\?'idle':animation\.name,name=`\$\{model\} — \$\{animation\.name\}`/);
    assert.match(source, /editor\._loadTemplate\(\{name:spec\.name,ext:spec\.ext,file:spec\.file,texture:spec\.texture\},\{studio:false\}\)/);
    const models = read('src', 'database', 'Database3DEditor.js');
    assert.match(models, /const key = studio \? entry\.name : Database3DEditor\.gameKey\(entry\.name\);/);
    assert.match(models, /readModelAsync\(buffer, format, baseUrl, entry\.texture \|\| '',\s*\{ beforeBuild: options\.beforeBuild, studio \}\)/);
    // A model changed on disk lets go of both forms.
    assert.equal((models.match(/for \(const key of \[(?:entry\.)?name, Database3DEditor\.gameKey\((?:entry\.)?name\)\]\)/g) || []).length, 2);
});
