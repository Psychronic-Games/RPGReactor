'use strict';
// The Forge closes every time, and its Prop Builder plays in its own window. Owner, 2026-12-11: "I can open the forge
// and then close it exactly one time. If I re-open the forge a 2nd time, it doesn't let me close the window, and the
// animations for prop builder no longer play."
const assert = require('node:assert/strict');
const test = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const src = file => fs.readFileSync(path.join(__dirname, '..', file), 'utf8');
const slice = (text, from, to) => { const a = text.indexOf(from), b = text.indexOf(to, a); assert.ok(a >= 0 && b > a, from); return text.slice(a, b); };

test('requestClose closes the Forge each time it is asked, not only the first', async () => {
    const body = slice(src('src/forge/ForgeManager.js'), '    requestClose() {', '\n    /** The open tool has work');
    const Manager = new Function(`return class { ${body} }`)();
    const forge = new Manager();
    let closes = 0, holds = false, answer = true;
    forge.workspaceModal = { style: { display: 'flex' } };
    forge._holdsWork = () => holds;
    forge._confirmDiscard = async () => answer;
    forge.close = () => { closes++; forge.workspaceModal.style.display = 'none'; };
    for (let round = 1; round <= 3; round++) {
        forge.workspaceModal.style.display = 'flex';
        assert.equal(await forge.requestClose(), true, 'round ' + round);
        assert.equal(closes, round, 'closed in round ' + round);
        assert.equal(forge.workspaceModal.style.display, 'none');
    }
    // Asked about unsaved work and kept open, then asked again: it asks again, and closes when told to.
    holds = true; answer = false;
    forge.workspaceModal.style.display = 'flex';
    assert.equal(await forge.requestClose(), false);
    answer = true;
    assert.equal(await forge.requestClose(), true);
    assert.equal(closes, 4);
    // Two asks at once share the one question.
    forge.workspaceModal.style.display = 'flex';
    const a = forge.requestClose(), b = forge.requestClose();
    assert.equal(a, b);
    await a;
    assert.equal(forge._closeRequest, null);
});

test('the Prop Builder asks whether its own window is the one worked in, and Passage loads again after a refusal', () => {
    const builder = src('src/forge/Props/PropBuilder.js');
    assert.match(builder, /previewActive\?\.\(this\.root\) === false/);
    assert.doesNotMatch(builder, /this\._root\b/, 'the builder keeps its element in `root`');
    const labels = src('src/utils/MapEdgeLabels.js');
    assert.match(labels, /loading\.then\(clear, clear\);/);
});
