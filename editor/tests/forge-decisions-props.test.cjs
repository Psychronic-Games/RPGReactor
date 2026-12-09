'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const editorRoot = path.resolve(__dirname, '..');
const propsDir = path.join(editorRoot, 'src', 'forge', 'Props');
const THREE = require(path.join(editorRoot, 'node_modules', 'three'));
global.THREE = THREE;

const Catalog = require(path.join(propsDir, 'PropCatalog.js'));
const Model = require(path.join(propsDir, 'PropModel.js'));
const Vehicle = require(path.join(propsDir, 'VehicleProp.js'));
const SpacePaint = require(path.join(propsDir, 'SpacePaint.js'));
const HelperThreads = require(path.join(editorRoot, 'src', 'forge', 'HelperThreads.js'));

function scratch(t) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rr-forge-decisions-props-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function makePropBuilder(extra = {}) {
    const win = Object.assign({
        RRPropModel: Model,
        RRPropCatalog: Catalog,
        RRFlagDesign: require(path.join(propsDir, 'FlagDesign.js')),
        RRFlagProp: require(path.join(propsDir, 'FlagProp.js')),
        RRPictureProp: require(path.join(propsDir, 'PictureProp.js')),
        RRFramedProp: require(path.join(propsDir, 'FramedProp.js')),
        RRPropCloth: require(path.join(propsDir, 'PropCloth.js')),
        RRPropSpriteSheet: require(path.join(propsDir, 'PropSpriteSheet.js')),
        dispatchEvent: () => {},
    }, extra.window || {});
    const ctx = Object.assign({
        THREE,
        console,
        Buffer,
        require,
        setTimeout,
        clearTimeout,
        requestAnimationFrame: () => 1,
        cancelAnimationFrame: () => {},
        URL: { revokeObjectURL: () => {}, createObjectURL: () => 'blob:mock' },
        CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
        sessionStorage: { getItem: () => null, setItem: () => {} },
        document: { addEventListener() {}, removeEventListener() {} },
        rrEscapeHtml: s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
        RRPropModel: Model,
        RRPropCatalog: Catalog,
        RRFlagDesign: win.RRFlagDesign,
        RRFlagProp: win.RRFlagProp,
        RRPictureProp: win.RRPictureProp,
        RRFramedProp: win.RRFramedProp,
        RRPropCloth: win.RRPropCloth,
        window: win,
    }, extra.globals || {});
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(propsDir, 'PropBuilder.js'), 'utf8') + '\nglobalThis.PropBuilder = PropBuilder;', ctx);
    return { Builder: ctx.PropBuilder, ctx, window: win };
}

function loadDatabase3DEditor() {
    const src = fs.readFileSync(path.join(editorRoot, 'src', 'database', 'Database3DEditor.js'), 'utf8');
    const ctx = {
        console,
        window: {},
        document: {},
        require,
    };
    vm.createContext(ctx);
    vm.runInContext(src + '\nglobalThis.Database3DEditor = Database3DEditor;', ctx);
    return ctx.Database3DEditor;
}

function makeModelPropsManager(projectPath) {
    const ctx = {
        console,
        require,
        document: { addEventListener() {}, removeEventListener() {} },
        ModelPropsPreview2D: class { constructor() {} bind() {} },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(fs.readFileSync(path.join(editorRoot, 'src', 'ModelPropsManager.js'), 'utf8') + '\nwindow.ModelPropsManager = ModelPropsManager;', ctx);
    const manager = new ctx.ModelPropsManager(projectPath ? { currentProject: { path: projectPath } } : null);
    manager.render = () => {};
    manager._syncPanel = () => {};
    return { Manager: ctx.ModelPropsManager, manager, ctx };
}

// ---------------------------------------------------------------------------
// Decision 2 caller — PropBuilder gallery delete refreshes Group dropdown
// ---------------------------------------------------------------------------
test('Decision 2 caller: PropBuilder resets designGroup when empty group is deleted and refreshes dropdown', async t => {
    const proj = scratch(t);
    const designsDir = path.join(proj, 'forge', 'prop_3d', 'props');
    fs.mkdirSync(path.join(designsDir, 'Alpha'), { recursive: true });
    fs.writeFileSync(path.join(designsDir, 'Alpha', 'Banner.json'), '{}');
    fs.mkdirSync(path.join(designsDir, 'Beta'), { recursive: true });
    fs.writeFileSync(path.join(designsDir, 'Beta', 'One.json'), '{}');
    fs.writeFileSync(path.join(designsDir, 'Beta', 'Two.json'), '{}');

    let renderGroupsCalls = [];
    const fakeDesigns = {
        card: () => '',
        picture: () => '',
        gallery: () => '',
        groups: base => {
            if (!base || !fs.existsSync(base)) return [];
            return fs.readdirSync(base, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name);
        },
        renderGroups: (select, base, current) => {
            renderGroupsCalls.push({ current, onDisk: fakeDesigns.groups(base) });
        },
        remove: async (base, group, name) => {
            const at = group ? path.join(base, group) : base;
            fs.rmSync(path.join(at, name + '.json'), { force: true });
            if (group && fs.existsSync(at) && fs.readdirSync(at).length === 0) {
                fs.rmdirSync(at);
            }
            return true;
        },
    };

    const { Builder } = makePropBuilder({
        globals: { RRForgeDesigns: fakeDesigns },
        window: { RRForgeDesigns: fakeDesigns },
    });
    const b = new Builder();
    b.projectController = { currentProject: { path: proj } };
    const box = { innerHTML: '', hidden: true, onclick: null };
    const select = { value: '' };
    b.root = {
        querySelector: sel => (sel === '.rr-c3d-gallery' ? box : sel === '.rr-prop-design-group' ? select : null),
    };

    // Case 1: Delete the only design in Alpha while designGroup === 'Alpha' -> designGroup resets to '' & dropdown refreshes
    b.designGroup = 'Alpha';
    b._openedDesign = { group: 'Alpha', name: 'Banner' };
    b._showGallery();
    box.onclick({
        target: {
            closest: sel => (sel === '[data-delete]' ? { dataset: { delete: 'Banner', group: 'Alpha' } } : null),
        },
    });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(b._openedDesign, null);
    assert.equal(b.designGroup, '', 'designGroup resets to empty string when deleted group no longer exists on disk');
    assert.equal(renderGroupsCalls.length, 1);
    assert.equal(renderGroupsCalls[0].current, '');
    assert.deepEqual(renderGroupsCalls[0].onDisk, ['Beta']);

    // Case 2: Delete one of two designs in Beta while designGroup === 'Beta' -> group still exists, designGroup stays 'Beta'
    renderGroupsCalls = [];
    b.designGroup = 'Beta';
    b._showGallery();
    box.onclick({
        target: {
            closest: sel => (sel === '[data-delete]' ? { dataset: { delete: 'One', group: 'Beta' } } : null),
        },
    });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(b.designGroup, 'Beta', 'designGroup stays when group still exists on disk');
    assert.equal(renderGroupsCalls.length, 1);
    assert.equal(renderGroupsCalls[0].current, 'Beta');

    // Case 3: User selected a new unsaved group 'UnsavedNew', then deletes last design in 'Beta' -> 'UnsavedNew' preserved, dropdown refreshed
    renderGroupsCalls = [];
    b.designGroup = 'UnsavedNew';
    b._showGallery();
    box.onclick({
        target: {
            closest: sel => (sel === '[data-delete]' ? { dataset: { delete: 'Two', group: 'Beta' } } : null),
        },
    });
    await new Promise(r => setTimeout(r, 10));
    assert.equal(b.designGroup, 'UnsavedNew', 'unrelated unsaved group choice is not clobbered');
    assert.equal(renderGroupsCalls.length, 1);
    assert.deepEqual(renderGroupsCalls[0].onDisk, []);
});

// ---------------------------------------------------------------------------
// Decision 7 — SpanProp span.placeSize default in ModelPropsManager
// ---------------------------------------------------------------------------
test('Decision 7: ModelPropsManager uses span.placeSize as default placement size and resets to 2 for non-span models', t => {
    const proj = scratch(t);
    const writeModel = (name, sidecar) => {
        const dir = path.join(proj, '3d', ...name.split('/'));
        fs.mkdirSync(dir, { recursive: true });
        if (sidecar !== undefined) fs.writeFileSync(path.join(dir, 'model.json'), JSON.stringify(sidecar));
    };
    writeModel('Props/BridgeSpan', { span: { tiles: 6, axis: 'x', origin: 'center', placeSize: 6.2 } });
    writeModel('Props/ShortSpan', { span: { tiles: 3, axis: 'x', origin: 'center', placeSize: 3.4 } });
    writeModel('Props/Chair', { transform: { offset: [0, 0, 0] } });
    writeModel('Props/BadSpanZero', { span: { placeSize: 0 } });
    writeModel('Props/BadSpanNeg', { span: { placeSize: -4 } });
    writeModel('Props/BadSpanStr', { span: { placeSize: '5' } });

    const { Manager, manager, ctx } = makeModelPropsManager(proj);

    // Static reader checks
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/BridgeSpan'), 6.2);
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/Chair'), null);
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/BadSpanZero'), null);
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/BadSpanNeg'), null);
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/BadSpanStr'), null);
    assert.equal(Manager.modelDefaultPlaceSize(proj, 'Props/Missing'), null);

    // chooseModel: span -> uses placeSize; same span -> keeps resized value; switch to non-span -> resets to 2
    manager.chooseModel({ name: 'Props/BridgeSpan', file: 'BridgeSpan' });
    assert.equal(manager.fields.size, 6.2, 'picking a span model sets fields.size to span.placeSize');

    manager.fields.size = 9.5;
    manager.chooseModel({ name: 'Props/BridgeSpan', file: 'BridgeSpan' });
    assert.equal(manager.fields.size, 9.5, 're-picking the same span model preserves current size');

    manager.chooseModel({ name: 'Props/Chair', file: 'Chair' });
    assert.equal(manager.fields.size, 2, 'switching back to a non-span model falls back to default 2');

    manager.chooseModel({ name: 'Props/BadSpanZero', file: 'BadSpanZero' });
    assert.equal(manager.fields.size, 2, 'non-positive span.placeSize falls back to 2');

    // openModelPicker: unchanged picker size adopts span.placeSize; explicit picker size is honored; switching back resets to 2
    ctx.ModelGraphicPicker = class {
        show(current, done) {
            const defaultSize = current ? current.size : 2;
            done({ name: 'Props/BridgeSpan', ext: '.glb', file: 'BridgeSpan', size: defaultSize, yaw: 0, pitch: 0, roll: 0 });
        }
    };
    manager.openModelPicker();
    assert.equal(manager.fields.size, 6.2, 'openModelPicker adopts span.placeSize when user did not override size');

    // Switch from BridgeSpan (6.2) to Chair without changing picker size -> resets to 2
    ctx.ModelGraphicPicker = class {
        show(current, done) {
            done({ name: 'Props/Chair', ext: '.glb', file: 'Chair', size: current.size, yaw: 0, pitch: 0, roll: 0 });
        }
    };
    manager.openModelPicker();
    assert.equal(manager.fields.size, 2, 'openModelPicker resets to 2 when switching from span model back to non-span model');

    // Pick ShortSpan and explicitly change size in picker -> keeps user-chosen size
    ctx.ModelGraphicPicker = class {
        show(current, done) {
            done({ name: 'Props/ShortSpan', ext: '.glb', file: 'ShortSpan', size: 8.5, yaw: 30, pitch: 0, roll: 0 });
        }
    };
    manager.openModelPicker();
    assert.equal(manager.fields.size, 8.5, 'explicit size edited in picker overrides span.placeSize');
    assert.equal(manager.fields.yaw, 30);
});

// ---------------------------------------------------------------------------
// Decision 8 — Database3DEditor sets seatsEdited/hardpointsEdited & PropBuilder.save honors them
// ---------------------------------------------------------------------------
test('Decision 8: Database3DEditor.withRiderSeats sets seatsEdited/hardpointsEdited selectively', () => {
    const Editor = loadDatabase3DEditor();
    const initial = {
        forward: '+z',
        seats: [{ posture: 'seated', seat: { at: [0, 0.9004, -0.1] } }],
        hardpoints: [{ slot: 0, at: [1.1004, 0.5, 0.2] }],
    };

    // Unchanged save (only 4th-decimal rounding differences): neither flag flips
    const unchanged = Editor.withRiderSeats(
        initial,
        [{ from: 0, markers: { seat: [0, 0.9004, -0.1] } }],
        [{ from: { key: 'hardpoints', index: 0 }, slot: 0, at: [1.1004, 0.5, 0.2] }]
    );
    assert.equal(unchanged.seatsEdited, undefined, 'unchanged seats do not set seatsEdited');
    assert.equal(unchanged.hardpointsEdited, undefined, 'unchanged hardpoints do not set hardpointsEdited');

    // Edit ONLY seats -> sets seatsEdited, leaves hardpointsEdited unset
    const editedSeats = Editor.withRiderSeats(
        initial,
        [{ from: 0, markers: { seat: [0, 1.05, -0.1] } }],
        [{ from: { key: 'hardpoints', index: 0 }, slot: 0, at: [1.1004, 0.5, 0.2] }]
    );
    assert.equal(editedSeats.seatsEdited, true, 'editing seats sets seatsEdited = true');
    assert.equal(editedSeats.hardpointsEdited, undefined, 'editing only seats does not set hardpointsEdited');

    // Edit ONLY hardpoints -> sets hardpointsEdited, leaves seatsEdited unset
    const editedHp = Editor.withRiderSeats(
        initial,
        [{ from: 0, markers: { seat: [0, 0.9004, -0.1] } }],
        [{ from: { key: 'hardpoints', index: 0 }, slot: 1, at: [1.2, 0.5, 0.2] }]
    );
    assert.equal(editedHp.hardpointsEdited, true, 'editing hardpoints sets hardpointsEdited = true');
    assert.equal(editedHp.seatsEdited, undefined, 'editing only hardpoints does not set seatsEdited');

    // Removing all hardpoints sets hardpointsEdited = true and deletes hardpoints
    const clearedHp = Editor.withRiderSeats(
        initial,
        [{ from: 0, markers: { seat: [0, 0.9004, -0.1] } }],
        []
    );
    assert.equal(clearedHp.hardpointsEdited, true);
    assert.equal('hardpoints' in clearedHp, false);
});

test('Decision 8: PropBuilder.save() overwrites unedited vehicle seats/hardpoints and preserves only edited ones', async t => {
    const proj = scratch(t);
    const dialog = { confirm: async () => true };
    const { Builder } = makePropBuilder({
        window: { RRDialog: dialog },
        globals: { RRDialog: dialog },
    });
    const b = new Builder();
    b.projectController = { currentProject: { path: proj } };
    b.name = 'TestVehicle';
    b._png = async () => new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);

    const propDir = path.join(proj, '3d', 'Props', 'TestVehicle');
    fs.mkdirSync(propDir, { recursive: true });
    const sidecarFile = path.join(propDir, 'model.json');

    // 1. Export without edited flags -> new vehicle seats/hardpoints replace old unedited ones
    fs.writeFileSync(sidecarFile, JSON.stringify({
        vehicle: {
            seats: [{ posture: 'seated', seat: { at: [9.9, 9.9, 9.9] } }],
            hardpoints: [{ slot: 0, at: [8.8, 8.8, 8.8] }],
        },
    }));
    b.recipe = Vehicle.fromPreset('compact');
    await b.save();
    const afterUnedited = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.notDeepEqual(afterUnedited.vehicle.seats[0].seat.at, [9.9, 9.9, 9.9], 'unedited seats update cleanly on re-export');
    assert.equal(afterUnedited.vehicle.seatsEdited, undefined);
    assert.equal('hardpoints' in afterUnedited.vehicle, false, 'stale unedited hardpoints removed when new vehicle has none');
    assert.equal(afterUnedited.vehicle.hardpointsEdited, undefined);

    // 2. End-to-end: edit seats with Database3DEditor.withRiderSeats -> PropBuilder re-export preserves edited seats & flag
    const Editor = loadDatabase3DEditor();
    const afterEdit = Editor.withRiderSeats(
        afterUnedited.vehicle,
        [{ from: 0, markers: { seat: [0.12, 0.95, 0.34] } }],
        []
    );
    assert.equal(afterEdit.seatsEdited, true);
    fs.writeFileSync(sidecarFile, JSON.stringify({ vehicle: afterEdit }));

    b.recipe = Vehicle.fromPreset('compact');
    await b.save();
    const afterSeatEdited = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.deepEqual(afterSeatEdited.vehicle.seats[0].seat.at, [0.12, 0.95, 0.34], 'edited seat preserved');
    assert.equal(afterSeatEdited.vehicle.seatsEdited, true, 'seatsEdited flag kept on merged vehicle');

    // 3. Hardpoints edited (kept) while seats NOT edited (updated) on a vehicle with seats
    fs.writeFileSync(sidecarFile, JSON.stringify({
        vehicle: {
            seats: [{ posture: 'seated', seat: { at: [7.7, 7.7, 7.7] } }],
            hardpoints: [{ slot: 2, at: [1.5, 0.6, 2.0] }],
            hardpointsEdited: true,
        },
    }));
    b.recipe = Vehicle.fromPreset('compact');
    await b.save();
    const afterHpEdited = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.notDeepEqual(afterHpEdited.vehicle.seats[0].seat.at, [7.7, 7.7, 7.7], 'unedited seats update even when hardpointsEdited is true');
    assert.deepEqual(afterHpEdited.vehicle.hardpoints, [{ slot: 2, at: [1.5, 0.6, 2.0] }], 'edited hardpoints preserved');
    assert.equal(afterHpEdited.vehicle.hardpointsEdited, true, 'hardpointsEdited flag kept on merged vehicle');

    // 4. Vehicle that generates its own hardpoints (shuttle): unedited hardpoints update cleanly, edited hardpoints stay, and explicitly cleared hardpoints stay cleared
    fs.writeFileSync(sidecarFile, JSON.stringify({
        vehicle: { hardpoints: [{ slot: 0, at: [9.9, 9.9, 9.9] }] },
    }));
    b.recipe = Vehicle.fromPreset('shuttle');
    await b.save();
    const afterShuttleUnedited = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.ok(Array.isArray(afterShuttleUnedited.vehicle.hardpoints) && afterShuttleUnedited.vehicle.hardpoints.length >= 2, 'shuttle emits built hardpoints');
    assert.notDeepEqual(afterShuttleUnedited.vehicle.hardpoints[0].at, [9.9, 9.9, 9.9], 'unedited hardpoints replaced by built hardpoints');

    fs.writeFileSync(sidecarFile, JSON.stringify({
        vehicle: { hardpointsEdited: true },
    }));
    b.recipe = Vehicle.fromPreset('shuttle');
    await b.save();
    const afterClearedHp = JSON.parse(fs.readFileSync(sidecarFile, 'utf8'));
    assert.equal('hardpoints' in afterClearedHp.vehicle, false, 'explicitly cleared hardpoints are not re-added');
    assert.equal(afterClearedHp.vehicle.hardpointsEdited, true);
});

// ---------------------------------------------------------------------------
// Decision 11 — SpacePaint.Rows consolidated onto RRHelperThreads
// ---------------------------------------------------------------------------
test('Decision 11: SpacePaint.Rows delegates to RRHelperThreads, matches single-thread output, and falls back gracefully', () => {
    const src = fs.readFileSync(path.join(propsDir, 'SpacePaint.js'), 'utf8');
    assert.doesNotMatch(src, /new Worker\(/, 'SpacePaint.js no longer duplicates its own Worker pool');
    assert.equal(typeof SpacePaint.threadTasks?.rowBand, 'function', 'SpacePaint exports threadTasks.rowBand');

    // 1. Mock RRHelperThreads verifies delegation & exact bit-for-bit output of threadTasks.rowBand
    const prevGlobal = globalThis.RRHelperThreads;
    const prevLeast = SpacePaint.Rows.LEAST;
    let calls = [];
    let closed = 0;
    try {
        SpacePaint.Rows.LEAST = 0;
        globalThis.RRHelperThreads = {
            _pool: [{}, {}],
            why: '',
            shared: bytes => new ArrayBuffer(Math.max(8, bytes)),
            count: () => 2,
            pool: () => [{}, {}],
            close: () => { closed++; },
            run: (file, task, jobOf, shared) => {
                calls.push({ file, task });
                for (let k = 0; k < 2; k++) {
                    const job = jobOf(k, {});
                    if (job != null) SpacePaint.threadTasks[task](job, shared);
                }
                return true;
            },
        };
        const o = { seed: 42, continents: 0.5, W: 32, H: 16 };
        const wide = [false, false, false, false, true];
        const threaded = SpacePaint.Rows.run('rockyFields', { seed: o.seed, continents: o.continents }, o.W, o.H, wide);
        assert.ok(Array.isArray(threaded) && threaded.length === 5);
        assert.equal(calls.length, 1);
        assert.equal(calls[0].task, 'rowBand');
        assert.ok(calls[0].file.endsWith('SpacePaint.js'));

        const single = wide.map(w => (w ? new Float64Array(o.W * o.H) : new Float32Array(o.W * o.H)));
        SpacePaint.rockyFields(o, o.W, o.H, 0, o.H, ...single);
        for (let i = 0; i < wide.length; i++) {
            assert.deepEqual(Array.from(threaded[i]), Array.from(single[i]), `field ${i} matches single-threaded output`);
        }

        // Also test cloudFields via Rows.run
        const cThreaded = SpacePaint.Rows.run('cloudFields', { seed: 42 }, o.W, o.H, [false, false]);
        const cSingle = [new Float32Array(o.W * o.H), new Float32Array(o.W * o.H)];
        SpacePaint.rowTasks.cloudFields({ seed: 42 }, o.W, o.H, 0, o.H, ...cSingle);
        assert.deepEqual(Array.from(cThreaded[0]), Array.from(cSingle[0]));
        assert.deepEqual(Array.from(cThreaded[1]), Array.from(cSingle[1]));

        assert.ok(SpacePaint.Rows._pool, 'Rows._pool proxies RRHelperThreads._pool');
        SpacePaint.Rows.close();
        assert.equal(closed, 1, 'Rows.close() proxies RRHelperThreads.close()');
    } finally {
        SpacePaint.Rows.LEAST = prevLeast;
        globalThis.RRHelperThreads = prevGlobal;
    }

    // 2. Real RRHelperThreads with force = true paints rocky + clouds identically to single-threaded
    const prevForce = HelperThreads.force;
    const least2 = SpacePaint.Rows.LEAST;
    try {
        HelperThreads.close();
        const opts = { seed: 19, style: 'terran', W: 64, H: 32, sea: 0.65, continents: 0.5, mountains: 0.6, caps: 0.4, craters: 0.1, craterSize: 0.5, glow: 0.3, colors: ['#103060', '#206090', '#3a7a40', '#807050', '#f0f0f0'], prefix: 'p' };
        const singleRocky = SpacePaint.rocky(opts);
        const singleClouds = SpacePaint.clouds({ seed: 19, W: 64, H: 32, cover: 0.5, color: '#ffffff', name: 'c.png' });

        HelperThreads.force = true;
        SpacePaint.Rows.LEAST = 0;
        const multiRocky = SpacePaint.rocky(opts);
        const multiClouds = SpacePaint.clouds({ seed: 19, W: 64, H: 32, cover: 0.5, color: '#ffffff', name: 'c.png' });

        if (HelperThreads._pool) {
            assert.deepEqual(Buffer.from(multiRocky.albedo.data), Buffer.from(singleRocky.albedo.data), 'real helper threads match single-threaded rocky albedo');
            assert.deepEqual(Buffer.from(multiClouds.data), Buffer.from(singleClouds.data), 'real helper threads match single-threaded clouds');
        }
    } finally {
        SpacePaint.Rows.LEAST = least2;
        HelperThreads.force = prevForce;
        SpacePaint.Rows.close();
    }

    // 3. Graceful fallback when RRHelperThreads is unavailable (no require, no global)
    const NatureKit = require(path.join(propsDir, 'NatureKit.js'));
    const vmCtx = { console, Math, Float32Array, Float64Array, Uint8Array, Int32Array, RRNatureKit: NatureKit };
    vmCtx.window = vmCtx;
    vm.createContext(vmCtx);
    vm.runInContext(src, vmCtx);
    const Paint = vmCtx.RRSpacePaint;
    Paint.Rows.LEAST = 0;
    assert.equal(Paint.Rows.pool(), null);
    assert.equal(Paint.Rows.run('rockyFields', { seed: 1, continents: 0.5 }, 16, 8, [false, false, false, false, true]), null);
    assert.doesNotThrow(() => Paint.Rows.close());
    const painted = Paint.clouds({ seed: 1, W: 16, H: 8, cover: 0.4, color: '#ffffff', name: 'c.png' });
    assert.equal(painted.data.length, 16 * 8 * 4, 'still paints cleanly on single thread when HelperThreads unavailable');
});
