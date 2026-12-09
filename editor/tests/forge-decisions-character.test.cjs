'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const appRoot = path.resolve(__dirname, '..');
const c3dDir = path.join(appRoot, 'src', 'forge', 'Character3D');
const readEditor = rel => fs.readFileSync(path.join(appRoot, rel), 'utf8');

const mkTmp = t => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-decisions-char-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
};

function makeFakeElement(tag = 'div', attrs = {}) {
    const listeners = new Map();
    return {
        tagName: tag.toUpperCase(),
        style: {},
        dataset: {},
        value: attrs.value ?? '',
        checked: !!attrs.checked,
        hidden: false,
        innerHTML: '',
        children: [],
        addEventListener(type, fn) {
            if (!listeners.has(type)) listeners.set(type, []);
            listeners.get(type).push(fn);
        },
        dispatch(type, event = {}) {
            const payload = Object.assign({ target: this }, event);
            for (const fn of listeners.get(type) || []) fn(payload);
        },
        append(...items) { this.children.push(...items); },
        appendChild(item) { this.children.push(item); return item; }
    };
}

function loadBuilderEnv({ withForgeDesigns = true, overrides = {} } = {}) {
    const flushed = [];
    const env = {
        console, Math, Date, JSON, Map, Set, Array, Object, String, Number, Boolean, RegExp, Error, TypeError,
        Uint8Array, Uint32Array, Float32Array, Int32Array, ArrayBuffer, Buffer, Promise,
        CustomEvent: function (t, d) { this.type = t; this.detail = d?.detail; },
        btoa: str => Buffer.from(str, 'binary').toString('base64'),
        setTimeout, clearTimeout,
        requestAnimationFrame: fn => setTimeout(() => fn(Date.now()), 0),
        cancelAnimationFrame: id => clearTimeout(id),
        URL: { createObjectURL: () => 'blob:mock', revokeObjectURL: () => {} },
        rrEscapeHtml: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        RRWriteFileAtomicSync: (io, target, data) => io.writeFileSync(target, data),
        require,
        process,
        document: {
            addEventListener: () => {},
            removeEventListener: () => {}
        },
        RPGReactorHost: { flush: async () => { flushed.push(Date.now()); } },
        dispatchEvent: () => {},
        RRDialog: { confirm: async () => true, prompt: async () => 'Hero' },
        RRHumanBody: {
            ANCESTRY: ['african', 'asian', 'caucasian'],
            PEOPLES: [{ id: 'mixed', label: 'Mixed' }],
            sexOf: r => (r && r.gender < 0.5 ? 'female' : 'male'),
            normalizeRecipe: r => Object.assign({ plan: 'human', gender: 0.5, weight: 0.5, headSize: 1, shapes: {}, morph: {}, anatomy: { detail: false }, ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 } }, r || {}),
            naturalRecipe: r => Object.assign({ plan: 'human', gender: 0.5, weight: 0.5, headSize: 1, shapes: {}, morph: {}, anatomy: { detail: false }, ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 } }, r || {})
        },
        RRCharacterModel: {
            normalize: r => Object.assign({
                plan: 'human', species: 'human', gender: 0.5, weight: 0.5, headSize: 1,
                shapes: {}, morph: { earsAway: 0, earHoles: 0 }, anatomy: { detail: false },
                bodyHair: { fur: 0, length: 1, pattern: 'natural', regions: {} },
                skinPattern: { eyeshadow: '' },
                ancestry: { african: 1 / 3, asian: 1 / 3, caucasian: 1 / 3 },
                outfit: [], props: [], features: {}, eyes: { size: 1, pupilSize: 1 },
                hair: { style: 'short', brows: { style: 'natural', height: 0 } }
            }, r || {}),
            fitsProp: () => true,
            build: () => ({ parts: [], bones: [], height: 1.7, textures: {}, clips: [] }),
            toGlb: async () => new Uint8Array([0x67, 0x6c, 0x54, 0x46])
        },
        RRCharacterProps: { PROPS: [], BY_ID: new Map() },
        RRCharacterWardrobe: { PRESETS: [], GARMENTS: [], BY_ID: new Map() },
        RRCharacterSpecies: { SPECIES: [{ id: 'human', label: 'Human', group: 'Common', recipe: {} }], BY_ID: new Map(), FEATURES: {} },
        RRRandomPartsMenu: { icon: () => '', html: () => '', bind: () => {}, load: () => new Set(['body']), save: () => {}, render: () => {} },
        ...overrides
    };
    env.window = env;
    env.globalThis = env;
    if (withForgeDesigns && !('RRForgeDesigns' in overrides)) {
        vm.runInNewContext(readEditor('src/forge/ForgeDesigns.js'), env, { filename: 'ForgeDesigns.js' });
    }
    vm.runInNewContext(readEditor('src/forge/Character3D/Character3DBuilder.js'), env, { filename: 'Character3DBuilder.js' });
    return { env, Character3DBuilder: env.Character3DBuilder, flushed };
}

// ── Decision 10a: DatabaseCharacterCreationEditor hides Anatomical detail ────
test('Decision 10a: DatabaseCharacterCreationEditor hides Anatomical detail UI while preserving saved rules.anatomy', () => {
    const renderedChecks = [];
    const fields = new Map();
    const wrapper = makeFakeElement('div');
    const container = {
        innerHTML: '',
        querySelector(sel) {
            if (!sel.startsWith('#')) return null;
            const id = sel.slice(1);
            if (!fields.has(id)) fields.set(id, makeFakeElement('input'));
            return fields.get(id);
        }
    };
    const fakeForm = {
        section(_id, _title, html) {
            container.innerHTML += html;
            return makeFakeElement('section');
        },
        fields(...parts) { return parts.join(''); },
        choice(id, _label, _opts, value) { fields.set(id, makeFakeElement('select', { value })); return `<select id="${id}"></select>`; },
        text(id) { fields.set(id, makeFakeElement('input')); return `<input id="${id}">`; },
        number(id, _label, value) { fields.set(id, makeFakeElement('input', { value })); return `<input id="${id}">`; },
        check(id, label, checked) {
            renderedChecks.push({ id, label, checked });
            fields.set(id, makeFakeElement('input', { checked }));
            return `<input type="checkbox" id="${id}">`;
        },
        note(text) { return `<p>${text}</p>`; }
    };
    const ctx = {
        window: {},
        document: { createElement: tag => makeFakeElement(tag) },
        DatabaseFlowForm: { page: () => ({ wrapper, form: fakeForm }) }
    };
    const Editor = vm.runInNewContext(readEditor('src/database/DatabaseCharacterCreationEditor.js') + '\nDatabaseCharacterCreationEditor;', ctx);

    const dbManager = {
        data: {},
        getActors: () => [],
        getCharacterCreationSettings: () => ({ mode: 'build', rules: { anatomy: true, face: true } })
    };
    const editor = new Editor(dbManager);
    editor.showDetail(container);

    // Anatomical detail checkbox is not rendered in the UI.
    assert.equal(renderedChecks.some(c => c.id === 'character-anatomy'), false, 'character-anatomy checkbox is hidden/omitted');
    assert.equal(container.innerHTML.includes('character-anatomy'), false);
    assert.deepEqual(
        renderedChecks.map(c => c.id),
        ['character-ask-name', 'character-body', 'character-face', 'character-hair', 'character-outfit', 'character-colors', 'character-extreme']
    );

    // Changing another rule persists the settings object while preserving saved rules.anatomy === true.
    fields.get('character-face').checked = false;
    fields.get('character-face').dispatch('change');
    wrapper.dispatch('change');
    assert.equal(dbManager.data.characterCreation.rules.face, false);
    assert.equal(dbManager.data.characterCreation.rules.anatomy, true, 'saved rules.anatomy is preserved');

    // Default rules.anatomy remains false when absent.
    assert.equal(editor.settings(null).rules.anatomy, false);
});

// ── Decision 10b: CharacterControls excludes slimefolk in-game ───────────────
test('Decision 10b: CharacterControls excludes slimefolk from allowedSpecies, tabs, and enforce', () => {
    const Controls = require(path.join(c3dDir, 'CharacterControls.js'));
    const Species = require(path.join(c3dDir, 'CharacterSpecies.js'));

    const allAllowed = Controls.allowedSpecies({ species: 'all' });
    assert.equal(allAllowed.includes('slimefolk'), false, 'slimefolk excluded from allowedSpecies(all)');
    assert.equal(allAllowed.length, Species.SPECIES.filter(s => s.id !== 'slimefolk').length);
    assert.ok(allAllowed.includes('human'));
    assert.ok(allAllowed.includes('merfolk'));
    assert.ok(allAllowed.includes('centaur'));

    assert.deepEqual(Controls.allowedSpecies({ species: 'slimefolk' }), []);
    assert.deepEqual(Controls.allowedSpecies({ species: ['human', 'slimefolk', 'elf'] }), ['human', 'elf']);

    const allTabs = Object.fromEntries(Controls.tabs({ species: 'all' }).map(tab => [tab.id, tab.controls]));
    const speciesOptIds = allTabs.species[0].options.map(o => o.id);
    assert.equal(speciesOptIds.includes('slimefolk'), false, 'slimefolk excluded from in-game Species tab');

    const slimeOnlyTabs = Controls.tabs({ species: 'slimefolk' });
    assert.equal(slimeOnlyTabs.some(t => t.id === 'species'), false);
    assert.equal(slimeOnlyTabs.some(t => t.id === 'outfit'), false);

    // enforce() rejects slimefolk even when rules.species === 'all'
    const enforcedAll = Controls.enforce({ species: 'slimefolk', plan: 'slime', outfit: [] }, { species: 'all' });
    assert.equal(enforcedAll.species, 'human');
    assert.equal(enforcedAll.plan, 'human');
    assert.ok(Array.isArray(enforcedAll.outfit) && enforcedAll.outfit.length > 0, 'clamped human starts dressed');

    const enforcedOnly = Controls.enforce({ species: 'slimefolk', plan: 'slime' }, { species: 'slimefolk' });
    assert.equal(enforcedOnly.species, 'human');
    assert.equal(enforcedOnly.plan, 'human');
});

// ── Decision 11a: Character3DBuilder delegates designs to RRForgeDesigns ─────
test('Decision 11a: index.html loads ForgeDesigns.js before Character3DBuilder.js', () => {
    const html = readEditor('index.html');
    const designsIdx = html.indexOf('src/forge/ForgeDesigns.js');
    const builderIdx = html.indexOf('src/forge/Character3D/Character3DBuilder.js');
    assert.ok(designsIdx > -1, 'ForgeDesigns.js is loaded in index.html');
    assert.ok(builderIdx > -1, 'Character3DBuilder.js is loaded in index.html');
    assert.ok(designsIdx < builderIdx, 'ForgeDesigns.js loads before Character3DBuilder.js');
});

test('Decision 11a: Character3DBuilder consolidates design CRUD & gallery onto RRForgeDesigns and refreshes groups on delete', async t => {
    const projectDir = mkTmp(t);
    const calls = [];
    const { env, Character3DBuilder, flushed } = loadBuilderEnv({ withForgeDesigns: true });

    // Spy on RRForgeDesigns methods while delegating to the real implementation.
    const realFD = env.RRForgeDesigns;
    const spiedFD = Object.assign({}, realFD);
    for (const fn of ['folderName', 'dir', 'groups', 'names', 'renderGroups', 'chooseGroup', 'save', 'read', 'remove', 'picture', 'card', 'gallery']) {
        spiedFD[fn] = (...args) => {
            calls.push(fn);
            return realFD[fn](...args);
        };
    }
    env.RRForgeDesigns = spiedFD;

    const selectEl = { innerHTML: '', value: '' };
    const nameInput = { value: '' };
    const galleryEl = { innerHTML: '', hidden: true, onclick: null };

    const b = new Character3DBuilder();
    b.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    b.root = {
        querySelector: sel => sel === '.rr-c3d-design-group' ? selectEl
            : sel === '.rr-c3d-name-input' ? nameInput
            : sel === '.rr-c3d-gallery' ? galleryEl
            : null
    };
    b._status = () => {};
    b._renderPanel = () => {};
    b._queueRebuild = () => {};
    b._dropHeldPreview = () => {};
    b._thumbnail = () => Buffer.from([137, 80, 78, 71]);

    // _folderName delegates to RRForgeDesigns.folderName
    assert.equal(b._folderName('  ..Hero..  '), 'Hero');
    assert.ok(calls.includes('folderName'));

    // _chooseDesignGroup delegates to RRForgeDesigns.chooseGroup and refreshes select
    await b._chooseDesignGroup('Heroes');
    assert.equal(b.designGroup, 'Heroes');
    assert.ok(calls.includes('chooseGroup'));
    assert.ok(calls.includes('renderGroups'));

    // saveDesign delegates to RRForgeDesigns.save and flushes
    b.name = 'Ada';
    b.recipe.weight = 0.85;
    await b.saveDesign();
    assert.ok(calls.includes('save'));
    assert.ok(flushed.length > 0);
    assert.ok(fs.existsSync(path.join(projectDir, 'forge', 'character_3d', 'characters', 'Heroes', 'Ada.json')));
    assert.ok(fs.existsSync(path.join(projectDir, 'forge', 'character_3d', 'characters', 'Heroes', 'Ada.png')));

    // _showGallery delegates to RRForgeDesigns.gallery / card / picture
    b._showGallery();
    assert.ok(calls.includes('gallery'));
    assert.match(galleryEl.innerHTML, /Ada/);
    assert.match(galleryEl.innerHTML, /Heroes/);
    assert.match(galleryEl.innerHTML, /data:image\/png;base64,/);

    // _openDesign delegates to RRForgeDesigns.read
    b.recipe.weight = 0.2;
    b.name = 'Other';
    b.designGroup = '';
    b._openDesign('Heroes', 'Ada');
    assert.ok(calls.includes('read'));
    assert.equal(b.name, 'Ada');
    assert.equal(b.recipe.weight, 0.85);
    assert.equal(b.designGroup, 'Heroes');

    // Simulate RRForgeDesigns.remove() removing an empty group directory upon deleting the last design.
    spiedFD.remove = async (base, group, name, tr) => {
        calls.push('remove');
        const ok = await realFD.remove(base, group, name, tr);
        if (ok && group) {
            const gDir = realFD.dir(base, group);
            if (fs.existsSync(gDir) && fs.readdirSync(gDir).length === 0) fs.rmdirSync(gDir);
        }
        return ok;
    };

    const deleted = await b._deleteDesign('Heroes', 'Ada');
    assert.equal(deleted, true);
    assert.ok(calls.includes('remove'));
    assert.equal(b._openedDesign, null);
    assert.equal(b.designGroup, '', 'designGroup resets to "" when empty group was removed');
    assert.equal(selectEl.value, '', 'group dropdown refreshed to No Group');
    assert.equal(selectEl.innerHTML.includes('value="Heroes"'), false, 'removed empty group no longer listed in dropdown');

    // Deleting a design in another group keeps an unrelated unsaved designGroup intact while still refreshing dropdown.
    b.designGroup = 'Villains';
    b.name = 'Golem';
    await b.saveDesign();
    b.designGroup = 'UnsavedNewGroup';
    await b._deleteDesign('Villains', 'Golem');
    assert.equal(b.designGroup, 'UnsavedNewGroup', 'unrelated unsaved designGroup is preserved');
    assert.equal(selectEl.value, 'UnsavedNewGroup');
    assert.equal(selectEl.innerHTML.includes('value="Villains"'), false);
});

test('Decision 11a: Character3DBuilder fallback works when RRForgeDesigns is undefined', async t => {
    const projectDir = mkTmp(t);
    const { Character3DBuilder } = loadBuilderEnv({ withForgeDesigns: false });
    const selectEl = { innerHTML: '', value: '' };
    const galleryEl = { innerHTML: '', hidden: true, onclick: null };

    const b = new Character3DBuilder();
    b.projectController = { getCurrentProject: () => ({ path: projectDir }) };
    b.root = {
        querySelector: sel => sel === '.rr-c3d-design-group' ? selectEl
            : sel === '.rr-c3d-gallery' ? galleryEl
            : null
    };
    b._status = () => {};
    b._renderPanel = () => {};
    b._queueRebuild = () => {};
    b._dropHeldPreview = () => {};
    b._thumbnail = () => Buffer.from([137, 80, 78, 71]);

    b.name = 'Scout';
    b.designGroup = 'Party';
    await b.saveDesign();
    b._showGallery();
    assert.match(galleryEl.innerHTML, /Scout/);
    b._openDesign('Party', 'Scout');
    assert.equal(b.name, 'Scout');
    const deleted = await b._deleteDesign('Party', 'Scout');
    assert.equal(deleted, true);
});

// ── Decision 11b: holdsWork() tracks unsaved sculpting edits & busy states ───
test('Decision 11b: Character3DBuilder.holdsWork() tracks unsaved edits, clean baselines, and busy states', async t => {
    const projectA = mkTmp(t);
    const projectB = mkTmp(t);
    const { Character3DBuilder } = loadBuilderEnv({ withForgeDesigns: true });

    const b = new Character3DBuilder();
    b._status = () => {};
    b._renderPanel = () => {};
    b._queueRebuild = () => {};
    b._dropHeldPreview = () => {};
    b._bindPreviewActivity = () => {};
    b._renderPage = () => {};
    b._start = () => {};
    b._thumbnail = () => null;
    b._paintSkinNow = async () => null;

    // 1. Freshly constructed builder is clean.
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false);

    // 2. Freshly opened in project A is clean.
    let activeProject = { path: projectA };
    const controller = { getCurrentProject: () => activeProject };
    b.renderInto({ innerHTML: '', querySelector: () => null }, controller);
    assert.equal(b.holdsWork(), false, 'clean on initial open');

    // 3. Sculpting edit makes holdsWork() true.
    b._set('weight', 0.92);
    b._commit();
    assert.equal(b._hasUnsavedEdits(), true);
    assert.equal(b.holdsWork(), true, 'dirty after sculpting edit');

    // 4. Undoing back to baseline returns holdsWork() to false.
    b._history(-1);
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false, 'clean after undoing back to baseline');

    // 5. Editing again, then saving design resets baseline to clean.
    b._set('weight', 0.88);
    b._commit();
    assert.equal(b.holdsWork(), true);
    b.name = 'Knight';
    await b.saveDesign();
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false, 'clean after saveDesign()');

    // 6. Editing, then opening a saved record resets baseline to clean.
    b._set('weight', 0.12);
    assert.equal(b.holdsWork(), true);
    b._openRecord('Loaded', { recipe: { weight: 0.65 } });
    assert.equal(b.recipe.weight, 0.65);
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false, 'clean after _openRecord()');

    // 7. Editing, then exporting model via _writeModel() resets baseline to exported snapshot.
    b.pack = {};
    b._set('weight', 0.77);
    assert.equal(b.holdsWork(), true);
    const exported = await b._writeModel('Knight', () => true);
    assert.equal(exported, true);
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false, 'clean after _writeModel()');

    // 8. Editing, then switching project resets baseline to clean.
    b._set('weight', 0.33);
    assert.equal(b.holdsWork(), true);
    activeProject = { path: projectB };
    b.renderInto({ innerHTML: '', querySelector: () => null }, controller);
    assert.equal(b._hasUnsavedEdits(), false);
    assert.equal(b.holdsWork(), false, 'clean after project switch');

    // 9. ForgeManager.onProjectChanged resets projectPath = null; re-opening resets baseline.
    b._set('weight', 0.44);
    assert.equal(b.holdsWork(), true);
    b.projectPath = null;
    b.renderInto({ innerHTML: '', querySelector: () => null }, controller);
    assert.equal(b.holdsWork(), false, 'clean after projectPath reset on project change');

    // 10. Busy export/save flags cause holdsWork() to return true even with no recipe edits.
    b._savingModel = true;
    assert.equal(b.holdsWork(), true, 'holdsWork true while _savingModel');
    b._savingModel = false;

    b._savingDesign = true;
    assert.equal(b.holdsWork(), true, 'holdsWork true while _savingDesign');
    b._savingDesign = false;

    b._sheetExporting = true;
    assert.equal(b.holdsWork(), true, 'holdsWork true while _sheetExporting');
    b._sheetExporting = false;

    assert.equal(b.holdsWork(), false);
});
