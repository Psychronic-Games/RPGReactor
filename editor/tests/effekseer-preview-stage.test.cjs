/**
 * Stepping through Effekseer animations in the database keeps one canvas, WebGL
 * context and Effekseer context instead of making and freeing them for each:
 * making them compiles Effekseer's shaders (100 of 150 ms a step, 2026-12-23).
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');

function world() {
    const log = [], timers = new Map();
    const context = {
        console, log,
        setTimeout: (fn, ms) => { timers.set(timers.size + 1, { fn, ms }); return timers.size; },
        clearTimeout: id => timers.delete(id),
        effekseer: { releaseContext: c => { log.push('free ' + c.name); c.nativeptr = null; } },
        RRHdrPreview: { release: gl => log.push('hdr ' + gl.name) }
    };
    vm.createContext(context);
    vm.runInContext(source.slice(source.indexOf('class DatabaseAnimationEditor {'), source.indexOf('\n// Export')) + '\nthis.Editor = DatabaseAnimationEditor;', context);
    const page = {};
    const stage = name => {
        let lost = false;
        return { canvas: { ownerDocument: page }, context: { name, nativeptr: 1, stopAll: () => log.push('stop ' + name) },
            gl: { name, isContextLost: () => lost, getExtension: () => ({ loseContext: () => { lost = true; log.push('lose ' + name); } }) } };
    };
    return { Editor: context.Editor, editor: Object.create(context.Editor.prototype), log, timers, page, stage };
}

test('the next animation takes the contexts the last one gave back', () => {
    const { editor, log, timers, page, stage } = world();
    assert.equal(editor._takeEffekseerStage(page), null);
    const a = stage('a');
    editor._parkEffekseerStage(a);
    assert.deepEqual(log, ['stop a', 'hdr a'], 'nothing of the last effect goes on, and its light buffers are freed');
    assert.equal(editor._takeEffekseerStage(page), a);
    assert.equal(timers.size, 0, 'and is not freed under the animation on screen');
    assert.equal(editor._takeEffekseerStage(page), null, 'one at a time');
});

test('contexts nobody takes are freed, and only one pair is ever kept', () => {
    const { Editor, editor, log, timers, page, stage } = world();
    editor._parkEffekseerStage(stage('a'));
    const [[, timer]] = timers;
    assert.equal(timer.ms, Editor.EFFEKSEER_STAGE_MS);
    timer.fn();
    assert.deepEqual(log.slice(2), ['free a', 'hdr a', 'lose a']);
    assert.equal(editor._takeEffekseerStage(page), null);
    log.length = 0;
    editor._parkEffekseerStage(stage('b'));
    const c = stage('c');
    editor._parkEffekseerStage(c);
    assert.deepEqual(log, ['stop b', 'hdr b', 'free b', 'hdr b', 'lose b', 'stop c', 'hdr c']);
    assert.equal(editor._takeEffekseerStage(page), c);
});

test('a lost context, a canvas of another window and the switch off all mean new ones', () => {
    const { Editor, editor, log, page, stage } = world();
    const lost = stage('lost');
    editor._parkEffekseerStage(lost);
    lost.gl.getExtension().loseContext();
    assert.equal(editor._takeEffekseerStage(page), null);
    editor._parkEffekseerStage(stage('other'));
    assert.equal(editor._takeEffekseerStage({}), null);
    assert.ok(log.includes('free lost') && log.includes('free other'));
    Editor.KEEP_EFFEKSEER_STAGE = false;
    log.length = 0;
    editor._parkEffekseerStage(stage('off'));
    assert.deepEqual(log, ['free off', 'hdr off', 'lose off']);
    assert.equal(editor._takeEffekseerStage(page), null);
});
