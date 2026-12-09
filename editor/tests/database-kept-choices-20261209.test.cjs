'use strict';
// Database pages that showed or saved something other than what the record holds (2026-12-09):
// an enemy action's deleted skill, Effekseer fields edited before the runtime is ready,
// a 3D model transform whose write failed, and per-phase sequence picks after switching away.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const editorRoot = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(editorRoot, 'src', file), 'utf8');
const quiet = { log() {}, debug() {}, warn() {}, error() {} };

/** An element with listeners that can be fired by hand. */
function fakeElement(props = {}) {
    const listeners = {};
    return {
        style: {}, value: '', ...props,
        addEventListener(type, fn) { (listeners[type] ||= []).push(fn); },
        fire(type) { for (const fn of listeners[type] || []) fn({}); },
        listenerCount(type) { return (listeners[type] || []).length; }
    };
}

test('an enemy action whose skill was deleted keeps it, shown as missing, and OK saves it unchanged', () => {
    const created = [];
    const document = {
        body: { appendChild(element) { this.child = element; } },
        createElement(tagName) {
            const element = fakeElement({
                tagName, children: [],
                appendChild(child) { this.children.push(child); },
                remove() {},
                // The skill list answers with the option the HTML marks selected, as a browser would.
                querySelector(selector) {
                    if (selector === '#action-edit-skill') {
                        const list = /<select id="action-edit-skill"[^>]*>([\s\S]*?)<\/select>/.exec(this.innerHTML || '')[1];
                        const picked = /<option value="(\d+)" selected>/.exec(list) || /<option value="(\d+)"/.exec(list);
                        return { value: picked[1] };
                    }
                    if (selector === '#action-edit-rating') return { value: '5' };
                    return null;
                },
                querySelectorAll() { return []; }
            });
            created.push(element);
            return element;
        }
    };
    const EnemyEditor = vm.runInNewContext(`${read('database/DatabaseEnemyEditor.js')}\nDatabaseEnemyEditor;`, { document, window: { I18n: null }, console: quiet });
    const editor = Object.create(EnemyEditor.prototype);
    const action = { skillId: 9, conditionType: 0, conditionParam1: 0, conditionParam2: 0, conditions: [], rating: 5 };
    const enemy = { id: 3, actions: [action] };
    const saved = [];
    editor.databaseManager = {
        getSkills: () => [null, { id: 1, name: 'Attack' }, { id: 2, name: 'Guard' }],
        getStates: () => [], getSystem: () => ({ switches: [] }),
        updateEnemy: (id, data) => saved.push(JSON.parse(JSON.stringify(data)))
    };
    editor.escapeHTML = value => String(value);
    editor.refreshEnemyDetail = () => {};
    editor.itemsOn = () => false;

    editor.showActionEditorModal(enemy, 0, action);
    const modal = created.find(element => /id="action-edit-skill"/.test(element.innerHTML || ''));
    const skillList = /<select id="action-edit-skill"[^>]*>([\s\S]*?)<\/select>/.exec(modal.innerHTML)[1];
    assert.match(skillList, /^<option value="9" selected>#9 \(Missing\)<\/option>/);
    assert.equal(skillList.match(/ selected>/g).length, 1, 'no other skill is chosen in its place');
    created.find(element => element.tagName === 'button' && element.textContent === 'OK').fire('click');
    assert.equal(saved.length, 1);
    assert.equal(saved[0].actions[0].skillId, 9);
});

test('the Effekseer fields save into the animation while the Effekseer runtime is missing or still loading', () => {
    const ids = ['effekseer-scale', 'effekseer-speed', 'effekseer-rotation-x', 'effekseer-rotation-y', 'effekseer-rotation-z',
        'effekseer-offset-x', 'effekseer-offset-y', 'effekseer-display-type', 'effekseer-align-bottom',
        'animation-preview-canvas', 'animation-play-btn', 'animation-stop-btn'];
    for (const loading of [false, true]) {
        const elements = Object.fromEntries(ids.map(id => [id, fakeElement({ id, getContext: () => null })]));
        Object.assign(elements['effekseer-scale'], { value: '100' });
        Object.assign(elements['effekseer-speed'], { value: '100' });
        for (const axis of ['x', 'y', 'z']) elements[`effekseer-rotation-${axis}`].value = '0';
        Object.assign(elements['effekseer-display-type'], { value: '0' });
        Object.assign(elements['effekseer-align-bottom'], { checked: false });
        const sandbox = {
            document: { getElementById: id => elements[id] || null },
            window: { _effekseerReady: false }, console: quiet,
            setTimeout: () => 0, clearTimeout() {}
        };
        // Loaded but not ready: the preview waits and retries; not loaded at all: it gives up.
        if (loading) sandbox.effekseer = {};
        const Editor = vm.runInNewContext(`${read('database/DatabaseAnimationEditor.js')}\nDatabaseAnimationEditor;`, sandbox);
        const editor = Object.create(Editor.prototype);
        const saved = [];
        editor.projectManager = { getCurrentProject: () => ({ path: '/game' }) };
        editor.databaseManager = { updateAnimation: (id, data) => saved.push(JSON.parse(JSON.stringify(data))) };
        editor._previewSetupGeneration = 1;
        const animation = { id: 4, effectName: 'Fire', scale: 100, speed: 100 };

        editor.setupEffekseerAnimationPlayback(animation);
        editor.setupEffekseerAnimationPlayback(animation); // a retry wires nothing twice
        elements['effekseer-scale'].value = '250';
        elements['effekseer-offset-x'].value = '-12';
        elements['effekseer-scale'].fire('change');
        assert.equal(animation.scale, 250, loading ? 'loading' : 'not loaded');
        assert.equal(animation.offsetX, -12);
        assert.equal(saved.length, 1, 'saved once through the database');
        assert.equal(saved[0].scale, 250);
        elements['effekseer-align-bottom'].checked = true;
        elements['effekseer-align-bottom'].fire('change');
        assert.equal(animation.alignBottom, true);
        assert.equal(elements['effekseer-speed'].listenerCount('change'), 1);
    }
});

test('a 3D model transform whose save fails stays unsaved', t => {
    const project = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-transform-save-'));
    t.after(() => fs.rmSync(project, { recursive: true, force: true }));
    const file = path.join(project, 'model.json');
    fs.writeFileSync(file, '{ broken');
    const status = { textContent: '' };
    const Reactor3D = {
        readModelTransform: ({ transform }) => ({ offset: transform?.offset || [0, 0, 0], rotate: transform?.rotate || [0, 0, 0], scale: transform?.scale ?? 1 })
    };
    const Editor = vm.runInNewContext(`${read('database/Database3DEditor.js')}\nDatabase3DEditor;`, {
        RRJson: require('../src/utils/JsonFiles.js'), console: quiet, process, require, nw: {}, window: {},
        Reactor3D, RRDialog: { alert: async () => {} }
    });
    const editor = Object.create(Editor.prototype);
    const before = { offset: [0, 0, 0], rotate: [0, 0, 0], scale: 1 };
    Object.assign(editor, {
        rulesPath: () => file, rawAnimations: [], rawEffects: [], rawTransform: before,
        _transformWork: { offset: [0, 2, 0], rotate: [0, 90, 0], scale: 2 },
        _detail: { querySelector: () => status }, selectedName: 'model',
        _t: (text, params) => text.replace('{error}', params?.error || ''),
        _animationPending: () => false, renderEditCard() {}, _refreshUnsaved() {}
    });
    assert.throws(() => editor.saveTransform({ quiet: true }), /JSON/);
    assert.equal(editor.rawTransform, before, 'the saved value is the one on disk');
    assert.deepEqual([...editor.pendingKinds()], ['transform'], 'still pending, so it is saved or asked about again');
    assert.equal(fs.readFileSync(file, 'utf8'), '{ broken');
});

/** A document just big enough for BattlePresentationEditor's assignment card. */
function fakeDocument() {
    const make = tag => {
        const node = { tagName: tag.toUpperCase(), children: [], attributes: {}, dataset: {}, className: '', style: {}, value: '', textContent: '', open: false,
            classList: { add(name) { node.className = (node.className + ' ' + name).trim(); } },
            setAttribute(k, v) { node.attributes[k] = String(v); }, getAttribute(k) { return node.attributes[k] ?? null; }, removeAttribute(k) { delete node.attributes[k]; },
            append(...items) { for (const item of items) { item.parentNode = node; node.children.push(item); } },
            appendChild(item) { node.append(item); return item; },
            replaceChildren(...items) { node.children = []; node.append(...items); },
            get firstElementChild() { return node.children[0] || null; },
            all() { return node.children.flatMap(child => [child, ...child.all()]); },
            querySelector(selector) { return node.querySelectorAll(selector)[0] || null; },
            querySelectorAll(selector) { const name = selector.replace(/^\./, ''); return node.all().filter(child => (selector.startsWith('.') ? child.className.split(' ').includes(name) : child.tagName === selector.toUpperCase())); } };
        return node;
    };
    return { createElement: make };
}

test('per-phase sequence picks left on a record after switching away can still be chosen again', () => {
    const document = fakeDocument();
    const B = require('../src/battle/BattleData.js');
    const Editor = vm.runInNewContext(`${read('battle/BattlePresentationEditor.js')}\nBattlePresentationEditor;`, { document, window: {}, ReactorBattleData: B, console: quiet });
    const settings = B.empty();
    settings.skills = { 5: { mode: 'phases', phases: { execute: { mode: 'sequence', sequenceId: 1 } } } };
    const db = { data: { actionSequences: [null, { id: 1, purpose: 'execute', name: 'Old Swing', steps: [] }], battlePresentation: settings }, mutationGeneration: 0 };
    const editor = new Editor({ databaseManager: db, updateStatus() {}, openDatabase() {}, showDatabaseDetail() {} });
    const container = document.createElement('div');
    container.append(document.createElement('div'));
    editor.assignment(container, 'skills', { id: 5, name: 'Slash' });
    const mainSelect = () => container.all().find(node => node.tagName === 'SELECT' && node.attributes['aria-label'] === 'Action Sequence');
    const values = () => mainSelect().children.map(option => option.value);

    mainSelect().value = 'inherit'; mainSelect().onchange();
    assert.equal(settings.skills[5].mode, 'inherit');
    assert.ok(values().includes('phases'), 'the older choice is still offered while its picks are kept');
    mainSelect().value = 'phases'; mainSelect().onchange();
    assert.equal(settings.skills[5].mode, 'phases');
    assert.deepEqual(JSON.parse(JSON.stringify(settings.skills[5].phases)), { execute: { mode: 'sequence', sequenceId: 1 } });

    // A record with no per-phase picks is not offered the older choice.
    const fresh = document.createElement('div');
    fresh.append(document.createElement('div'));
    editor.assignment(fresh, 'skills', { id: 6, name: 'Bash' });
    const freshSelect = fresh.all().find(node => node.tagName === 'SELECT' && node.attributes['aria-label'] === 'Action Sequence');
    assert.ok(!freshSelect.children.some(option => option.value === 'phases'));
});
