const test = require('node:test');
const assert = require('node:assert/strict');
const BattleRoomView = require('../../runtime/reactor_battle_room.js');

function makeCutaway(overrides = {}) {
    return {
        rrCutTop: { value: 4.35, ...overrides.rrCutTop },
        rrCutRadius: { value: 4.5, ...overrides.rrCutRadius },
        rrCutFocusCount: { value: 3, ...overrides.rrCutFocusCount },
        rrCutBattle: { value: 1, ...overrides.rrCutBattle },
        rrOpenCount: { value: 6, ...overrides.rrOpenCount },
        rrOpenFeet: { value: 2, ...overrides.rrOpenFeet },
        rrCutEye: { value: [78.5, 7.15, 45.25] },
        rrCutFocus: { value: [78.5, 4.27, 52.5] }
    };
}

function makeLevelsCut() {
    return {
        rrLvlCount: { value: 2 },
        rrLvlOver: { value: Float32Array.from([12, 1, 2, 3]) },
        rrLvlTop: { value: 8 },
        rrLvlRoom: { value: Float32Array.from([1, 2, 3, 4]) },
        rrLvlRock: { value: Float32Array.from([5, 6, 7, 8]) }
    };
}

test('BattleRoomView.ownLevelCuts neutralizes stale map cutaway uniforms and restores them', () => {
    const prevR3D = globalThis.Reactor3D;
    try {
        const cut = makeCutaway();
        const lvl = makeLevelsCut();
        globalThis.Reactor3D = {
            _cutawayUniforms: cut,
            Levels: { NO_CROP: 1e9, cut: lvl, rock() {} }
        };
        const view = Object.create(BattleRoomView.prototype);
        view.map = { id: 8 };

        const restore = view.ownLevelCuts();
        assert.equal(cut.rrCutTop.value, 1e9);
        assert.equal(cut.rrCutRadius.value, 0);
        assert.equal(cut.rrCutFocusCount.value, 0);
        assert.equal(cut.rrCutBattle.value, 0);
        assert.equal(cut.rrOpenCount.value, 0);
        assert.equal(cut.rrOpenFeet.value, 0);
        assert.equal(lvl.rrLvlCount.value, 0);

        restore();
        assert.equal(cut.rrCutTop.value, 4.35);
        assert.equal(cut.rrCutRadius.value, 4.5);
        assert.equal(cut.rrCutFocusCount.value, 3);
        assert.equal(cut.rrCutBattle.value, 1);
        assert.equal(cut.rrOpenCount.value, 6);
        assert.equal(cut.rrOpenFeet.value, 2);
        assert.equal(lvl.rrLvlCount.value, 2);
        assert.deepEqual([...lvl.rrLvlOver.value], [12, 1, 2, 3]);
    } finally {
        globalThis.Reactor3D = prevR3D;
    }
});

test('BattleRoomView.ownLevelCuts still suspends map cutaway when Levels.cut is absent', () => {
    const prevR3D = globalThis.Reactor3D;
    try {
        const cut = makeCutaway();
        globalThis.Reactor3D = { _cutawayUniforms: cut };
        const view = Object.create(BattleRoomView.prototype);
        view.map = { id: 8 };

        const restore = view.ownLevelCuts();
        assert.equal(cut.rrCutRadius.value, 0);
        assert.equal(cut.rrCutTop.value, 1e9);
        assert.equal(cut.rrOpenCount.value, 0);

        restore();
        assert.equal(cut.rrCutRadius.value, 4.5);
        assert.equal(cut.rrCutTop.value, 4.35);
        assert.equal(cut.rrOpenCount.value, 6);
    } finally {
        globalThis.Reactor3D = prevR3D;
    }
});

test('BattleRoomView.drawPaced clears cutaway uniforms during renderGuest and restores on throw', () => {
    const prevR3D = globalThis.Reactor3D;
    try {
        const cut = makeCutaway();
        globalThis.Reactor3D = { _cutawayUniforms: cut };
        let seenRadius = -1;
        const view = Object.create(BattleRoomView.prototype);
        view.map = { id: 8 };
        view.slowScale = 1;
        view.paceEase = 0;
        view.scene = {};
        view.camera = {};
        view.view = {
            renderGuest() {
                seenRadius = cut.rrCutRadius.value;
                throw new Error('simulated draw error');
            }
        };

        assert.throws(() => view.drawPaced(), /simulated draw error/);
        assert.equal(seenRadius, 0, 'rrCutRadius must be 0 during renderGuest');
        assert.equal(cut.rrCutRadius.value, 4.5, 'rrCutRadius must be restored in finally');
    } finally {
        globalThis.Reactor3D = prevR3D;
    }
});

test('BattleRoomView.addModel marks battler and weapon models as cutaway bodies, not props or events', async () => {
    const prevR3D = globalThis.Reactor3D;
    try {
        const marked = [];
        globalThis.Reactor3D = {
            cloneModelTemplate: t => ({
                scale: { setScalar() {} },
                position: { set() {} },
                rotation: { set() {} },
                userData: {},
                updateMatrixWorld() {},
                __reactorClips: [],
                _tag: t.tag
            }),
            applyModelTransform() {},
            readModelTransform() { return null; },
            readModelRig() { return null; },
            carveModelParts() {},
            readModelParts() { return []; },
            applyPivotOverrides() {},
            readModelPivots() { return null; },
            prepareModelInstance() { return null; },
            readModelAnimationRules() { return []; },
            readModelEffects() { return []; },
            propEffectList() { return []; },
            propAnimationList() { return []; },
            cutawayMarkMaterials(obj) { marked.push(obj._tag); }
        };

        const view = Object.create(BattleRoomView.prototype);
        view.disposed = false;
        view.frame = 0;
        view.models = new Map();
        view.billboards = new Map();
        view.settings = { projection: '3d' };
        view.scene = { add() {} };
        view.light = () => {};
        view.ensureShadow = () => {};
        view.place = () => {};
        view.assets = {
            async model(spec) {
                return { template: { tag: spec.name, userData: { glbSize: { x: 1, y: 2, z: 1 } } }, sidecar: null };
            },
            warn(err) { throw err; }
        };

        await view.addModel('actor:0', { name: 'Fleagus', ext: '.glb', file: 'Fleagus', size: 2 }, { x: 0, y: 0, z: 0 });
        await view.addModel('enemy:0', { name: 'Psychronic', ext: '.glb', file: 'Psychronic', size: 4 }, { x: 5, y: 0, z: 0 });
        await view.addModel('extra:sword', { name: 'Sword', ext: '.glb', file: 'Sword', size: 1 }, { x: 0, y: 0, z: 0 });
        await view.addModel('prop:1', { name: 'Tree-01', ext: '.glb', file: 'Tree-01', size: 14 }, { x: 10, y: 0, z: 0 });
        await view.addModel('event:1', { name: 'NPC', ext: '.glb', file: 'NPC', size: 2 }, { x: 8, y: 0, z: 0 });

        assert.deepEqual(marked, ['Fleagus', 'Psychronic', 'Sword']);
        assert.equal(view.models.get('actor:0').object.__rrCutBody, true);
        assert.equal(view.models.get('enemy:0').object.__rrCutBody, true);
        assert.equal(view.models.get('extra:sword').object.__rrCutBody, true);
        assert.equal(view.models.get('prop:1').object.__rrCutBody, undefined);
        assert.equal(view.models.get('event:1').object.__rrCutBody, undefined);
    } finally {
        globalThis.Reactor3D = prevR3D;
    }
});

test('BattleRoomView.claimShadows refreshes lit materials without calling dispose so ShaderWarmup.recompile keeps models visible', () => {
    const prevR3D = globalThis.Reactor3D;
    try {
        let shadowsWanted = true;
        const touched = [];
        globalThis.Reactor3D = {
            Shadows: {},
            claimShadows: () => true,
            shadowsWanted: () => shadowsWanted,
            touchMaterial: m => touched.push(m)
        };
        let disposed = 0;
        const litMat = { __battleRoomLight: true, needsUpdate: false, dispose() { disposed++; } };
        const plainMat = { needsUpdate: false, dispose() { disposed++; } };
        const view = Object.create(BattleRoomView.prototype);
        view.settings = { projection: '3d' };
        view.map = { id: 8 };
        view.renderer = {};
        view._shadowed = true;
        view.scene = {
            traverse(fn) {
                fn({ material: litMat });
                fn({ material: [plainMat] });
            }
        };

        // No-op when shadow state is unchanged
        assert.equal(view.claimShadows(), true);
        assert.equal(litMat.needsUpdate, false);
        assert.equal(disposed, 0);

        // Toggle shadows OFF mid-battle (e.g. Auto-Quality step)
        shadowsWanted = false;
        assert.equal(view.claimShadows(), false);
        assert.equal(view._shadowed, false);
        assert.equal(disposed, 0, 'claimShadows must not dispose materials and wipe live GPU programs');
        assert.equal(litMat.needsUpdate, true);
        assert.equal(plainMat.needsUpdate, false);
        assert.deepEqual(touched, [litMat]);
    } finally {
        globalThis.Reactor3D = prevR3D;
    }
});
