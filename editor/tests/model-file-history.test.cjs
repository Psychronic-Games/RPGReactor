/**
 * Database > 3D Models: the page's file history. What the page writes goes to disk at once; Undo and Redo
 * step through those writes, Cancel puts every file back as it was when the Database opened, OK and Apply
 * keep them (Database3DEditor.beginFileSession ... commitFileSession).
 */
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Editor = require('../src/database/Database3DEditor.js');

function page(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-model-history-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const e = Object.create(Editor.prototype);
    Object.assign(e, { selectedName: 'Crate', _detail: null, _templates: {}, _k: key => key, _t: (text, values) => text.replace(/\{(\w+)\}/g, (_, k) => values?.[k] ?? ''),
        _releaseTemplate() {}, discardPending() { this.dropped = (this.dropped || 0) + 1; }, _project: () => ({ path: dir }) });
    e.beginFileSession();
    return { e, dir };
}
const tick = () => new Promise(resolve => setTimeout(resolve, 0));

test('each write is a step: Undo puts the file back, Redo writes it again', async t => {
    const { e, dir } = page(t);
    const settings = path.join(dir, 'model.json'), weights = path.join(dir, 'rig.bin');
    fs.writeFileSync(settings, '{"effects":[]}');
    e._writeFileAtomic(fs, settings, '{"effects":[{"name":"Glow"}]}');
    await tick();
    e._writeFileAtomic(fs, weights, Buffer.from([1, 2, 3]));
    await tick();
    assert.equal(e._undoSteps.length, 2);
    assert.equal(e._stepName(e._undoSteps[0]), 'Effect “Glow” added', 'a step is named by what changed in the model\'s settings');
    assert.equal(e._stepName(e._undoSteps[1]), 'a change to Crate', 'a file that is not settings: whose it was');
    assert.equal(await e.undoFileChange(), true);
    assert.equal(fs.existsSync(weights), false, 'a file the step made is taken away again');
    assert.equal(await e.undoFileChange(), true);
    assert.equal(fs.readFileSync(settings, 'utf8'), '{"effects":[]}');
    assert.equal(await e.undoFileChange(), false, 'nothing left to undo');
    assert.equal(e.dropped, 2, 'unsaved card work is dropped with each step');
    await e.redoFileChange();
    assert.equal(fs.readFileSync(settings, 'utf8'), '{"effects":[{"name":"Glow"}]}');
    assert.ok(e._logLines.some(line => line.text === 'Undone: Effect “Glow” added'));
    assert.ok(e._logLines.some(line => line.text === 'Redone: Effect “Glow” added'));
});

test('writes in one turn are one step; a file written again quickly (a dragged slider) stays one step', async t => {
    const { e, dir } = page(t);
    const a = path.join(dir, 'a.json'), b = path.join(dir, 'b.json');
    e._writeFileAtomic(fs, a, '1');
    e._writeFileAtomic(fs, b, '1');
    await tick();
    assert.equal(e._undoSteps.length, 1, 'Optimize writes the model and its settings: one step');
    e._writeFileAtomic(fs, a, '2');
    await tick();
    e._writeFileAtomic(fs, a, '3');
    await tick();
    assert.equal(e._undoSteps.length, 2);
    await e.undoFileChange();
    assert.equal(fs.readFileSync(a, 'utf8'), '1', 'back to before the drag began');
    e._writeFileAtomic(fs, a, '1');
    assert.equal(e._undoSteps.length, 1, 'writing what is there already is no step');
});

test('Cancel puts every file back as it was when the Database opened; OK keeps them', async t => {
    const { e, dir } = page(t);
    const settings = path.join(dir, 'model.json'), source = path.join(dir, 'crate.fbx');
    fs.writeFileSync(settings, 'original');
    fs.writeFileSync(source, 'fbx bytes');
    assert.equal(e.hasFileChanges(), false);
    e._writeFileAtomic(fs, settings, 'changed');
    await tick();
    e._writeFileAtomic(fs, settings, 'changed again');
    e._removeFile(fs, source);
    assert.equal(e.hasFileChanges(), true);
    assert.equal(await e.revertFileSession(), true);
    assert.equal(fs.readFileSync(settings, 'utf8'), 'original');
    assert.equal(fs.readFileSync(source, 'utf8'), 'fbx bytes', 'a removed file comes back');
    assert.equal(e.hasFileChanges(), false);
    assert.equal(e._undoSteps.length, 0, 'a new session');

    e._writeFileAtomic(fs, settings, 'kept');
    e.commitFileSession();
    assert.equal(e.hasFileChanges(), false, 'after OK or Apply there is nothing for Cancel to put back');
    assert.equal(await e.revertFileSession(), false);
    assert.equal(fs.readFileSync(settings, 'utf8'), 'kept');
    assert.equal(e._undoSteps.length, 1, 'Undo still reaches what was kept');
});

test('the Database begins the history when it opens and Cancel, OK and Apply end it', () => {
    const ui = fs.readFileSync(path.join(__dirname, '..', 'src', 'DatabaseEditorUI.js'), 'utf8');
    assert.match(ui, /if \(!this\._dataSnapshot\) this\.reactor3dEditor\?\.beginFileSession\?\.\(\);/);
    assert.match(ui, /const cancelAndClose = \(\) => \{[\s\S]{0,300}revertFileSession/);
    assert.equal((ui.match(/this\.reactor3dEditor\?\.commitFileSession\?\.\(\);/g) || []).length, 3, 'OK, Apply, and a whole save (Ctrl+S, Playtest: keepSavedPageFiles, 2026-12-06)');
    const page = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'Database3DEditor.js'), 'utf8');
    assert.doesNotMatch(page.replace(/_removeFile\(fs, filePath\) \{[\s\S]*?\n    \}/, '').replace(/_putFileState[\s\S]*?\n    \}/, ''),
        /fs\.rmSync\((filePath|stale|binPath)/, 'files of a model are taken away through the history');
});

test('a step names what changed: effects, animations, parts and variants by name, other sections by theirs', t => {
    const { e } = page(t);
    const step = (before, after) => ({ files: new Map([['/p/3d/Arm/model.json', { before: Buffer.from(JSON.stringify(before)), after: Buffer.from(JSON.stringify(after)) }]]), model: 'Arm' });
    assert.equal(e._stepName(step({ animations: [{ name: 'Swing', degrees: 20 }] }, { animations: [{ name: 'Swing', degrees: 30 }] })), 'Animation “Swing” changed');
    assert.equal(e._stepName(step({ parts: [{ name: 'part-1' }] }, {})), 'Part “part-1” removed');
    assert.equal(e._stepName(step({}, { pivots: { arm: [0, 1, 0] } })), 'Pivots changed');
    assert.equal(e._stepName(step({}, { effects: [{ name: 'A' }, { name: 'B' }] })), 'Effect “A” added (and 1 more)');
    const named = step({}, { effects: [{ name: 'A' }] });
    named.label = 'Optimize Arm';
    assert.equal(e._stepName(named), 'Optimize Arm', 'a step its doer named keeps that name');
});
