// Controls (keys and buttons, jump on 3D maps) and physics (jump, gravity, falls).
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const repoRoot = path.resolve(__dirname, '..', '..');
const read = p => fs.readFileSync(path.join(repoRoot, p), 'utf8');

function sandbox(system = {}, mapPhysics = null) {
    const context = { console, Math, JSON, Number, Object, Array, $dataSystem: system, $dataMap: { reactor3d: mapPhysics ? { physics: mapPhysics } : {} },
        Input: { keyMapper: { 13: 'ok', 32: 'ok', 90: 'ok', 27: 'escape' }, gamepadMapper: { 0: 'ok', 2: 'shift' } } };
    context.window = context; context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(read('runtime/reactor_controls.js'), context);
    vm.runInContext(read('runtime/reactor_physics.js'), context);
    return context;
}

test('on a 3D map the jump keys jump, and leaving gives them back exactly; a player\'s own changes are kept', () => {
    const c = sandbox();
    c.ReactorControls.applyProject();
    assert.equal(c.Input.keyMapper[32], 'ok', 'no project controls: the stock map stands');
    c.Input.keyMapper[70] = 'ok';
    c.ReactorControls.setField3D(true);
    assert.equal(c.Input.keyMapper[32], 'jump');
    assert.equal(c.Input.gamepadMapper[2], 'jump');
    assert.equal(c.Input.keyMapper[90], 'ok', 'Z still confirms');
    c.ReactorControls.setField3D(false);
    assert.equal(c.Input.keyMapper[32], 'ok');
    assert.equal(c.Input.gamepadMapper[2], 'shift');
    assert.equal(c.Input.keyMapper[70], 'ok', 'a remap made in game survives');
    const off = sandbox({ reactorControls: { jump: false } });
    off.ReactorControls.setField3D(true);
    assert.equal(off.Input.keyMapper[32], 'ok', 'jumping off: Space stays confirm');
    const own = sandbox({ reactorControls: { keys: { 13: 'ok', 75: 'ok' }, gamepad: { 0: 'ok' }, jumpKeys: [74], jumpButtons: [] } });
    own.ReactorControls.applyProject();
    assert.deepEqual(Object.keys(own.Input.keyMapper).sort(), ['13', '75'], 'the project\'s keys are the game\'s');
    own.ReactorControls.setField3D(true);
    assert.equal(own.Input.keyMapper[74], 'jump');
});

test('a jump reaches its height under any gravity; the Moon only makes it last longer', () => {
    const run = gravity => {
        const c = sandbox({ reactorPhysics: { gravity, jumpHeight: 1.5 } });
        c.Reactor3D = { isMap3D: () => true, groundHeightAt: () => 0, TERRAIN_SLOPE_LIMIT: 0.75 };
        const who = { x: 0, y: 0, _realX: 0, _realY: 0, _reactorGround: 0 };
        c.ReactorPhysics.update(who);
        assert.equal(c.ReactorPhysics.jump(who), true);
        let peak = 0, frames = 0;
        do { c.ReactorPhysics.update(who); peak = Math.max(peak, who._reactorAir); frames++; } while (who._reactorAir > 0 && frames < 5000);
        return { peak, frames };
    };
    const earth = run(1), moon = run(0.166);
    assert.ok(Math.abs(earth.peak - 1.5) < 0.1, `earth peak ${earth.peak}`);
    assert.ok(Math.abs(moon.peak - 1.5) < 0.1, `moon peak ${moon.peak}`);
    assert.ok(moon.frames > earth.frames * 2.2, 'about √6 times longer');
});

test('down a step a walker keeps its footing; off a ledge it falls, and a long fall hurts when the map says so', () => {
    const c = sandbox({}, { fallDamage: true, fallFrom: 3, fallPercent: 10 });
    let ground = 0;
    c.Reactor3D = { isMap3D: () => true, groundHeightAt: () => ground, TERRAIN_SLOPE_LIMIT: 0.75 };
    const hurt = [];
    const player = { x: 0, y: 0, _realX: 0, _realY: 0, _reactorGround: 5 };
    c.$gamePlayer = player;
    c.$gameParty = { members: () => [{ isAlive: () => true, mhp: 100, gainHp: v => hurt.push(v) }], isAllDead: () => false };
    player._reactorAlt = 1; ground = 0;
    c.ReactorPhysics.update(player);
    assert.equal(c.ReactorPhysics.isAirborne(player), false, 'a one-level step is walked down, not fallen');
    assert.equal(player._reactorAlt, 1 - c.ReactorPhysics.STEP_SPEED, 'and come down over a few frames, not in one');
    let frames = 1;
    while (player._reactorAlt > 0 && frames < 20) { c.ReactorPhysics.update(player); frames++; assert.equal(c.ReactorPhysics.isAirborne(player), false); }
    assert.deepEqual([frames, player._reactorAlt, player._reactorAir, player._reactorVz, player._reactorStepDown], [4, 0, 0, 0, false], 'four frames for a tile, then on the ground');
    assert.deepEqual(hurt, [], 'no landing: nothing fell');
    player._reactorAlt = 8;
    c.ReactorPhysics.update(player);
    assert.ok(player._reactorAir > 7, 'off a ledge: in the air');
    for (let i = 0; i < 200 && player._reactorAir > 0; i++) c.ReactorPhysics.update(player);
    assert.equal(player._reactorAir, 0, 'landed');
    assert.deepEqual(hurt, [-50], 'fell 8, safe 3: five tiles at 10% of max HP');
});

test('deep water is swum: a fall in splashes and bobs up unhurt, a swimmer jumps out and climbs onto a low bank', () => {
    const c = sandbox({}, { fallDamage: true, fallFrom: 1, fallPercent: 10 });
    // A bank at 0 for x < 5, a pool floor at -6 beyond it, the surface at -1.
    let bank = 0;
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, hasWater: () => true,
        groundHeightAt: (m, x) => (x < 5 ? bank : -6), waterLevelAt: (m, x) => (x >= 5 ? -1 : null) };
    const hurt = [];
    const player = { x: 5, y: 0, _realX: 5, _realY: 0, _reactorGround: 0, _reactorAlt: 0 };
    c.$gamePlayer = player;
    c.$gameParty = { members: () => [{ isAlive: () => true, mhp: 100, gainHp: v => hurt.push(v) }], isAllDead: () => false };
    let deepest = 0;
    for (let i = 0; i < 400; i++) { c.ReactorPhysics.update(player); deepest = Math.min(deepest, player._reactorAlt); }
    assert.ok(player._reactorSplash, 'splashed in');
    assert.ok(deepest < -3.3, `dipped under the float (${deepest})`);
    assert.ok(Math.abs(player._reactorAlt - -3.2) < 0.05, `floats 2.2 under the surface (${player._reactorAlt})`);
    assert.equal(c.ReactorPhysics.isSwimming(player), true);
    assert.equal(c.ReactorPhysics.isAirborne(player), false, 'a swimmer is not in the air');
    assert.deepEqual(hurt, [], 'water breaks a fall');
    assert.equal(c.ReactorPhysics.jump(player), true, 'a swimmer can jump');
    let peak = -10;
    for (let i = 0; i < 300; i++) { c.ReactorPhysics.update(player); peak = Math.max(peak, player._reactorAlt); }
    assert.ok(Math.abs(peak - 0.25) < 0.12, `the jump clears the surface by the jump height (${peak})`);
    assert.equal(c.ReactorPhysics.isSwimming(player), true, 'back in the water');
    // Onto a bank half a tile over the surface: climbed over a few frames.
    bank = -0.5; player._realX = 4; player.x = 4;
    c.ReactorPhysics.update(player);
    assert.ok(player._reactorAlt < -0.5 && player._reactorClimb, 'climbing, not teleported');
    for (let i = 0; i < 60; i++) c.ReactorPhysics.update(player);
    assert.equal(player._reactorAlt, -0.5);
    assert.equal(c.ReactorPhysics.isSwimming(player), false);
    // Swimming off keeps the old rule: the pool is the floor.
    const dry = sandbox({ reactorPhysics: { swim: false } });
    dry.Reactor3D = c.Reactor3D;
    assert.equal(dry.ReactorPhysics.floatHeight({}, 6, 0, -6), null);
});

test('a swimmer dives while Dash is held, holds its depth, rises with Jump, and never goes through the bottom', () => {
    const c = sandbox();
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, hasWater: () => true, groundHeightAt: () => -6, waterLevelAt: () => -1 };
    const who = { x: 5, y: 0, _realX: 5, _realY: 0, _reactorGround: -6, _reactorAlt: -3.2, _reactorSwim: true };
    for (let i = 0; i < 60; i++) c.ReactorPhysics.update(who);
    for (let i = 0; i < 40; i++) { c.ReactorPhysics.steerDive(who, true, false); c.ReactorPhysics.update(who); }
    for (let i = 0; i < 200; i++) c.ReactorPhysics.update(who);
    assert.ok(Math.abs(who._reactorAlt - (-3.2 - 2)) < 0.05, `held at two tiles down (${who._reactorAlt})`);
    assert.equal(c.ReactorPhysics.isUnderwater(who), true);
    assert.equal(c.ReactorPhysics.jump(who), false, 'no leap from under the surface');
    for (let i = 0; i < 400; i++) { c.ReactorPhysics.steerDive(who, true, false); c.ReactorPhysics.update(who); }
    assert.ok(who._reactorAlt >= -6 + 0.3 - 0.05, `stops above the bottom (${who._reactorAlt})`);
    for (let i = 0; i < 400; i++) { c.ReactorPhysics.steerDive(who, false, true); c.ReactorPhysics.update(who); }
    assert.ok(Math.abs(who._reactorAlt - -3.2) < 0.05 && who._reactorDive === 0, 'back at the surface');
    assert.equal(c.ReactorPhysics.jump(who), true, 'and leaps out from there');
});

test('water is a volume: lit materials and the sky dim through it, per scene, and the sheet itself is exempt', () => {
    const lighting = read('runtime/reactor_3d_lighting.js'), core = read('runtime/reactor_3d.js'), world = read('runtime/reactor_3d_world.js');
    assert.match(lighting, /Reactor3D\.injectWaterVolume\(this, shader\);\n    \};/);
    assert.match(lighting, /material && material\.__reactorWater\) \|\|/);
    assert.match(core, /if \(this\.useSceneWater\) this\.useSceneWater\(scene(?:, camera)?\);/);
    assert.match(core, /Reactor3D\.waterVolumeMaterial\(material\)/);
    assert.match(world, /this\.noteWaterVolume\(focus\);/);
});

test('the terrain lets a swimmer into deep water and out onto a low bank only', () => {
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const saved = {};
    const stub = { hasWater: () => true, terrainOf: () => null, hasPieces: () => false, stairPieceAt: () => null,
        groundHeightAt: (m, x) => (x < 5 ? bankHeight : -6), waterLevelAt: (m, x) => (x >= 5 ? -1 : null) };
    let bankHeight = 0;
    for (const key of Object.keys(stub)) { saved[key] = R[key]; R[key] = stub[key]; }
    try {
        const map = { width: 10, height: 10 };
        global.ReactorPhysics = { settings: () => ({ swim: true, swimDepth: 2.2 }) };
        assert.equal(R.terrainBlocks(map, 4, 0, 5, 0), false, 'in off the bank');
        assert.equal(R.terrainBlocks(map, 5, 0, 6, 0), false, 'across the pool');
        assert.equal(R.terrainBlocks(map, 5, 0, 4, 0), true, 'a bank a whole tile over the surface is jumped onto, not climbed');
        bankHeight = -0.5;
        assert.equal(R.terrainBlocks(map, 5, 0, 4, 0), false, 'out onto a bank a step over the surface');
        global.ReactorPhysics = { settings: () => ({ swim: false, swimDepth: 2.2 }) };
        bankHeight = 0;
        assert.equal(R.terrainBlocks(map, 4, 0, 5, 0), true, 'no swimming: deep water is not walked into');
    } finally {
        delete global.ReactorPhysics;
        for (const key of Object.keys(saved)) R[key] = saved[key];
    }
});

test('the runtime loads controls before physics, and every build ships both', () => {
    const main = read('runtime/reactor_main.js');
    assert.ok(main.indexOf('"js/reactor_controls.js"') > 0 && main.indexOf('"js/reactor_controls.js"') < main.indexOf('"js/reactor_physics.js"'));
    for (const file of ['editor/build-scripts/build.js', 'editor/build-scripts/build-worker.js', 'editor/build-scripts/dist-editor-worker.js']) {
        assert.match(read(file), /'reactor_controls\.js', 'reactor_physics\.js'/, file);
    }
});

test('a ladder is climbed, not stood on: off its top onto the ledge, onto it from the ledge, never walked up', () => {
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const pieces = [{ id: 1, kind: 'wall', x: 5, y: 5, z: 0, rot: 0, material: '' }];
    for (let z = 0; z < 5; z++) pieces.push({ id: 2 + z, kind: 'ladder', x: 5, y: 6, z, rot: 2, material: '' });
    const map = { width: 10, height: 10, reactor3d: { version: 1, mode: '3d', pieces } };
    const ladder = R.ladderAt(map, 5, 6);
    assert.deepEqual([ladder.dir, ladder.bottom, ladder.top], [8, 0, 5], 'climbs north, toward the wall, a storey');
    assert.ok(R.groundHeightAt(map, 5.5, 6.5, 5) < 0.5, 'nobody stands on a ladder');
    assert.equal(R.terrainBlocks(map, 5, 6, 5, 5, 0), true, 'the wall is not walked up from the foot');
    assert.equal(R.terrainBlocks(map, 5, 6, 5, 5, 5), false, 'from the top of the ladder onto the wall top');
    assert.equal(R.terrainBlocks(map, 5, 5, 5, 6, 5), false, 'from the wall top onto the ladder');
    assert.equal(R.terrainBlocks(map, 5, 6, 5, 7, 0), false, 'walks away at the foot');
    const physics = read('runtime/reactor_physics.js');
    assert.match(physics, /Game_Player\.prototype\.moveStraight = function\(d\)/);
    assert.match(physics, /if \(ladder && height > ground \+ 0\.02\) \{/);
});

test('the editor and the runtime know the same piece kinds (a ladder is placeable and survives a save)', () => {
    const E = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MapElevation.js'));
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    assert.deepEqual([...E.PIECE_KINDS].sort(), [...R.PIECE_KINDS].sort());
    assert.equal(E.normalizePiece({ kind: 'ladder', x: 1, y: 1, z: 0, rot: 2 }, { width: 5, height: 5 }).kind, 'ladder');
});

test('a placed ladder is edited whole: its height from the foot, its turn, its move and its removal', () => {
    const src = read('editor/src/PieceBuilderManager.js'), bar = read('editor/src/BuildHotbar.js'), css = read('editor/css/styles.css');
    assert.match(src, /setLadderHeight\(piece, height, record = true\)/);
    // The whole ladder: every column of a wide one (its flight), else the one stack.
    assert.match(src, /if \(piece\.kind === 'ladder'\) \{\n[^\n]*\n\s+const ids = new Set\(\(flight \? flight\.pieces : this\.ladderStack\(piece\)\)/);
    assert.match(src, /const gone = new Set\(piece\.kind === 'ladder' \? \(flight \? flight\.pieces : this\.ladderStack\(piece\)\)/);
    assert.match(bar, /if \(s\.piece\) \{ const f = manager\.ladderFlight\(s\.piece\); manager\.setLadderSize\(s\.piece, key === 'height' \? size : \(f \? f\.height : 1\), key === 'width' \? size : \(f \? f\.width : 1\)\); \}/);
    assert.match(css, /\.rr-build-note\.rr-build-wrap \{ white-space: normal;/);
});

test('the Shape slot offers every shape, a placed shape changes kind in place, and a shape lands under the pointer', () => {
    const bar = read('editor/src/BuildHotbar.js'), manager = read('editor/src/PieceBuilderManager.js'), view = read('editor/src/MapEditor3D.js');
    assert.match(bar, /class="rr-build-shapes"/);
    assert.match(bar, /manager\.updateSelected\(patch\);\n\s+\} else \{ manager\.lastShape = kind; manager\.setKind\(kind\); \}/);
    assert.match(manager, /shapeOffsetFor\(target\) \{/);
    assert.match(view, /const off = manager\.shapeOffsetFor \? manager\.shapeOffsetFor\(target\) : null;/);
});

test('from the bottom of a deep pool the water lifts a swimmer to the surface and no further', () => {
    const c = sandbox({ reactorPhysics: { gravity: 0.5 } });
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, hasWater: () => true, groundHeightAt: () => -20, waterLevelAt: () => -1 };
    const who = { x: 5, y: 0, _realX: 5, _realY: 0, _reactorGround: -20, _reactorAlt: -20, _reactorSwim: true };
    let highest = -Infinity;
    for (let i = 0; i < 1200; i++) { c.ReactorPhysics.update(who); highest = Math.max(highest, who._reactorAlt); }
    assert.ok(highest <= -3.2 + 1e-6, `never past the float (${highest})`);
    assert.ok(Math.abs(who._reactorAlt - -3.2) < 0.05, 'floats there');
    assert.equal(c.ReactorPhysics.isAirborne(who), false);
});

test('a swimmer steers its depth with the camera in third and first person', () => {
    const c = sandbox();
    const held = new Set(['forward']);
    c.Input.dir4 = 0;
    c.Reactor3D = { Camera: { currentState: () => ({ mode: 'thirdPerson' }), look: { pitch: 70 }, held } };
    assert.ok(c.ReactorPhysics.lookDive({}) > 0.9, 'looking down dives');
    c.Reactor3D.Camera.look.pitch = -10;
    assert.ok(c.ReactorPhysics.lookDive({}) < -0.5, 'looking up rises');
    c.Reactor3D.Camera.look.pitch = 27;
    assert.equal(c.ReactorPhysics.lookDive({}), 0, 'the resting view swims level');
    c.Reactor3D.Camera.currentState = () => ({ mode: 'fixed' });
    c.Reactor3D.Camera.look.pitch = 70;
    assert.equal(c.ReactorPhysics.lookDive({}), 0, 'fixed views keep Dash and Jump');
});

test('a ladder placed beside a wall leans on it, and its preview shows that', () => {
    const manager = read('editor/src/PieceBuilderManager.js'), view = read('editor/src/MapEditor3D.js');
    assert.match(manager, /ladderRotFor\(target\) \{/);
    assert.match(manager, /if \(this\.kind === 'ladder'\) \{ const rot = this\.ladderRotFor\(target\); if \(rot !== null\) piece\.rot = rot; \}/);
    assert.match(view, /manager\.ladderRotFor\(target\) \?\? manager\.rot/);
});

test('a ladder laid on a slab still reaches the ground, and Jump pushes off a ladder', () => {
    const R = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const pieces = [];
    for (let z = 1; z < 6; z++) pieces.push({ id: z, kind: 'ladder', x: 5, y: 6, z, rot: 2, material: '' });
    const map = { width: 10, height: 10, reactor3d: { version: 1, mode: '3d', pieces } };
    assert.equal(R.ladderAt(map, 5, 6).bottom, 0, 'the foot reaches the ground a level under it');
    const c = sandbox();
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ladderAt: () => ({ dir: 8, bottom: 0, top: 6 }) };
    c.$dataMap = map;
    const who = { x: 5, y: 6, _realX: 5, _realY: 6, _reactorGround: 0, _reactorAlt: 5, _reactorOnLadder: true };
    c.ReactorPhysics.update(who);
    assert.equal(who._reactorOnLadder, true, 'held on the ladder');
    assert.equal(c.ReactorPhysics.jump(who), true, 'Jump works on a ladder');
    c.ReactorPhysics.update(who);
    assert.ok(who._reactorAlt > 5, 'and pushes off it rather than being held');
});

test('the see-through corridor aims at where a character is, not the ground under it', () => {
    const lighting = read('runtime/reactor_3d_lighting.js');
    assert.match(lighting, /const standing = c => Reactor3D\.characterGround\(mapData, c\) \+ \(Number\(c\._reactorAir\) \|\| 0\);/);
    assert.match(lighting, /const og = standing\(other\);/);
});

test('a follower on a ladder climbs to its leader and waits to step on until it is there', () => {
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    const follower = Object.assign(new Game_Follower(), { x: 5, y: 6, _realX: 5, _realY: 6, _reactorGround: 0, _reactorAlt: 0, direction: () => 8, isMoving: () => false, setDirection() {} });
    const player = { x: 5, y: 5, _reactorAlt: 6 };
    c.$gamePlayer = Object.assign(player, { followers: () => ({ _data: [follower] }) });
    c.$dataMap = { reactor3d: {} };
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ladderAt: (m, x, y) => (x === 5 && y === 6 ? { dir: 8, bottom: 0, top: 6 } : null) };
    assert.equal(c.ReactorPhysics.followerClimbing(follower), true);
    for (let i = 0; i < 200; i++) c.ReactorPhysics.update(follower);
    assert.ok(Math.abs(follower._reactorAlt - 6) < 1e-6, 'up to the leader on the roof');
    assert.equal(c.ReactorPhysics.followerClimbing(follower), false);
    player._reactorAlt = 0;
    for (let i = 0; i < 200; i++) c.ReactorPhysics.update(follower);
    assert.ok(follower._reactorAlt < 0.05, 'and down after it');
});

test('a ladder above a climber is not a roof over it, and the party climbs one ladder a body length apart', () => {
    const lighting = read('runtime/reactor_3d_lighting.js'), physics = read('runtime/reactor_physics.js');
    assert.match(lighting, /piece\.kind !== "doorway" && piece\.kind !== "ladder"/);
    assert.match(physics, /ReactorPhysics\.LADDER_GAP = 3;/);
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    const follower = Object.assign(new Game_Follower(), { x: 5, y: 6, _reactorAlt: 0 });
    const player = { x: 5, y: 6, _reactorAlt: 20, _reactorOnLadder: true, followers: () => ({ _data: [follower] }) };
    c.$gamePlayer = player;
    c.$dataMap = {};
    c.Reactor3D = { ladderAt: () => ({ dir: 8, bottom: 0, top: 60 }) };
    assert.equal(c.ReactorPhysics.followerLadderTarget(follower).target, 17, 'below the leader going up');
    follower._reactorAlt = 30;
    assert.equal(c.ReactorPhysics.followerLadderTarget(follower).target, 23, 'above it going down');
});

test('a landing plays its sound; a fatal fall on a 3D map goes limp, holds the game over, then ends it', () => {
    const c = sandbox({ reactorPhysics: { fallDamage: true, fallFrom: 3, fallPercent: 100, landSe: { name: 'Land' }, hardLandSe: { name: 'Crack' } } });
    const played = [];
    c.AudioManager = { playSe: se => played.push(se.name) };
    c.Graphics = { frameCount: 1000 };
    c.Reactor3D = { isMap3D: () => true, groundHeightAt: () => 0, TERRAIN_SLOPE_LIMIT: 0.75, MODE_3D: '3d', mapMode: () => '3d' };
    const scenes = [];
    c.SceneManager = { goto: scene => scenes.push(scene) };
    c.Scene_Gameover = function() {};
    c.$gameTemp = {};
    c.$gameScreen = { startFlash() {} };
    let hp = 100;
    const member = { isAlive: () => hp > 0, mhp: 100, gainHp: v => { hp = Math.max(0, hp + v); } };
    c.$gameParty = { members: () => [member], isAllDead: () => hp <= 0 };
    const follower = { _reactorAir: 0 };
    const player = { _realX: 0, _realY: 0, followers: () => ({ visibleFollowers: () => [follower] }) };
    c.$gamePlayer = player;
    c.ReactorPhysics.isAirborne = character => character._reactorAir > 0;
    const settings = c.ReactorPhysics.settings();
    c.ReactorPhysics.onLand(player, 1.2, settings);
    assert.deepEqual(played, ['Land'], 'a jump lands with the landing sound');
    c.ReactorPhysics.onLand(player, 20, settings);
    assert.deepEqual(played, ['Land', 'Crack'], 'a hard landing plays its own');
    assert.ok(player._reactorRagdoll && follower._reactorRagdoll, 'the party goes limp');
    assert.ok(player._reactorRagdoll.vy < 0, 'carrying the impact');
    assert.deepEqual(scenes, [], 'the game over waits for the bodies');
    c.Graphics.frameCount += c.ReactorPhysics.FATAL_FALL_FRAMES;
    c.ReactorPhysics.updateFatalFall();
    assert.equal(scenes.length, 1, 'then the game ends');
    const flat = sandbox({ reactorPhysics: { fallDamage: true, fallFrom: 3, fallPercent: 100, ragdoll: false } });
    Object.assign(flat, { SceneManager: c.SceneManager, Scene_Gameover: c.Scene_Gameover, $gameTemp: {}, $gameScreen: c.$gameScreen, $gamePlayer: player, Reactor3D: c.Reactor3D });
    hp = 100; flat.$gameParty = c.$gameParty;
    flat.ReactorPhysics.onLand(player, 20, flat.ReactorPhysics.settings());
    assert.equal(scenes.length, 2, 'with limp bodies off, a fatal fall ends the game at once');
});

test('a ragdoll lays a standing figure down on the ground, whole', () => {
    require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
    const THREE = global.THREE;
    const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const object = new THREE.Group();
    const joints = { Hips: [0, 1.5, 0], Spine: [0, 1.9, 0], Chest: [0, 2.2, 0], Neck: [0, 2.6, 0], Head: [0, 2.75, 0],
        LeftUpperArm: [0.35, 2.45, 0], LeftLowerArm: [0.45, 1.95, 0], LeftHand: [0.5, 1.5, 0],
        RightUpperArm: [-0.35, 2.45, 0], RightLowerArm: [-0.45, 1.95, 0], RightHand: [-0.5, 1.5, 0],
        LeftUpperLeg: [0.18, 1.45, 0], LeftLowerLeg: [0.18, 0.8, 0], LeftFoot: [0.18, 0.12, 0],
        RightUpperLeg: [-0.18, 1.45, 0], RightLowerLeg: [-0.18, 0.8, 0], RightFoot: [-0.18, 0.12, 0] };
    const meshes = [];
    for (const [name, at] of Object.entries(joints)) {
        const node = new THREE.Object3D();
        node.position.set(...at);
        object.add(node);
        meshes.push({ mesh: node, parts: [{ name }] });
    }
    const holder = { object, binding: { meshes } };
    const character = { _reactorRagdoll: { vx: 0.02, vz: 0, vy: -0.3 } };
    for (let frame = 0; frame < 300; frame++) {
        global.Graphics = { frameCount: frame };
        Reactor3D.stepRagdoll(holder, character);
    }
    delete global.Graphics;
    const doll = holder.ragdoll;
    assert.ok(!doll.rigid, 'a full rig goes limp');
    const ys = doll.points.map(point => point.p.y);
    assert.ok(ys.every(Number.isFinite), 'no point lost to NaN');
    assert.ok(Math.max(...ys) < 0.6, `lying down (highest point ${Math.max(...ys).toFixed(2)})`);
    assert.ok(Math.min(...ys) >= 0.05, 'nothing through the ground');
    assert.ok(doll.still > 30, 'and at rest');
    for (const [a, b, length] of doll.constraints.slice(0, 16)) {
        assert.ok(Math.abs(doll.points[a].p.distanceTo(doll.points[b].p) - length) < 0.05, 'the bones keep their lengths');
    }
});

test('a jump taken walking up a step (a stair, a stepped roof) goes on rising instead of landing', () => {
    const c = sandbox({ reactorPhysics: { jumpHeight: 1.25 } });
    let ground = 0;
    c.Reactor3D = { isMap3D: () => true, groundHeightAt: () => ground, TERRAIN_SLOPE_LIMIT: 0.75 };
    const player = { x: 0, y: 0, _realX: 0, _realY: 0, _reactorGround: 0, _reactorAlt: 0 };
    c.$gamePlayer = player;
    c.ReactorPhysics.update(player);
    assert.ok(c.ReactorPhysics.jump(player));
    ground = 0.65;
    c.ReactorPhysics.update(player);
    assert.ok(player._reactorVz > 0, 'still rising after the step');
    assert.ok(player._reactorAlt >= 0.65, 'carried up onto it');
    let peak = 0;
    for (let i = 0; i < 120; i++) { c.ReactorPhysics.update(player); peak = Math.max(peak, player._reactorAlt); }
    assert.ok(peak > 1.2, `the jump still clears its height over the step (${peak.toFixed(2)})`);
    assert.equal(player._reactorAir, 0, 'and lands on it');
});

test('a sun lights the ground under it however high it hangs, and the light grid covers its whole column', () => {
    require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
    const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
    const [sun] = Reactor3D.readMapLights({ reactor3d: { lights: [{ type: 'sun', x: 10, y: 10, height: 200, radius: 600 }] } });
    assert.equal(sun.type, Reactor3D.LIGHT_SUN);
    assert.equal(sun.radius, 600, 'a sun reaches further than any lamp');
    assert.match(Reactor3D.lightGlsl(false), /lc\.w > 2\.5[\s\S]*length\(d\.xz\)/, 'its falloff is across the ground');
    const grid = Object.create(Reactor3D.LightGrid);
    grid.size = [4, 4, 4]; grid.step = 5;
    const cells = [];
    const pos = new Float32Array([10, 200, 10, 30]), color = new Float32Array([1, 1, 1, 3]), aim = new Float32Array([0, -1, 0, -1]);
    grid.fill(null, [0, 0, 0], 1, pos, color, aim, -1, cells);
    const nx = 4, ny = 4;
    const lowest = cells.some(cell => Math.floor(cell / nx) % ny === 0);
    assert.ok(lowest, 'the ground cells under a sun 200 tiles up are lit');
    const editorLights = fs.readFileSync(path.join(repoRoot, 'editor/src/utils/MapLights.js'), 'utf8');
    assert.match(editorLights, /const TYPES = \['point', 'spot', 'beam', 'sun'\]/);
    assert.match(editorLights, /key: 'sun', type: 'sun'/);
});

test('jump keys taken back on a 3D map are put back and said', () => {
    const src = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'runtime', 'reactor_controls.js'), 'utf8');
    assert.match(src, /ReactorControls\.checkField3D = function\(scene\) \{/);
    assert.match(src, /Graphics\.frameCount % 60 === 0\) ReactorControls\.checkField3D\(this\);/);
});

test('jump keys put back on a 3D map give back what they did before the map, not "jump"', () => {
    const c = sandbox();
    class Scene_Map {}
    c.Scene_Map = Scene_Map;
    c.Reactor3D = { isMap3D: () => true };
    c.ReactorControls.setField3D(true);
    c.Input.keyMapper[32] = 'ok'; // a plugin's key config writes the keyboard back; the pad keeps "jump"
    c.console = { warn() {} };
    assert.equal(c.ReactorControls.checkField3D(new Scene_Map()), true);
    assert.equal(c.Input.keyMapper[32], 'jump');
    c.ReactorControls.setField3D(false);
    assert.equal(c.Input.gamepadMapper[2], 'shift', 'the pad button dashes again off the map');
    assert.equal(c.Input.keyMapper[32], 'ok');
});

function gameSandbox() {
    const c = sandbox();
    vm.runInContext(`
        class Game_CharacterBase { update() {} locate(x, y) { this.x = x; this.y = y; this._reactorGround = undefined; } isMoving() { return false; } }
        class Game_Player extends Game_CharacterBase {}
        class Game_Follower extends Game_CharacterBase { chaseCharacter() { this.chased = (this.chased || 0) + 1; } }
        Object.assign(globalThis, { Game_CharacterBase, Game_Player, Game_Follower });
    `, c);
    vm.runInContext(read('runtime/reactor_physics.js'), c);
    return c;
}

test('a transfer lands on the ground there, not at the height the character had', () => {
    const c = gameSandbox();
    c.Reactor3D = { isMap3D: () => true, groundHeightAt: () => 0, TERRAIN_SLOPE_LIMIT: 0.75 };
    c.$gamePlayer = new c.Game_Player();
    const hurt = [];
    c.$gameParty = { members: () => [{ isAlive: () => true, mhp: 100, gainHp: v => hurt.push(v) }], isAllDead: () => false };
    c.$dataSystem = { reactorPhysics: { fallDamage: true, fallFrom: 3 } };
    const player = Object.assign(c.$gamePlayer, { _realX: 0, _realY: 0, _reactorAlt: 12, _reactorGround: 12, _reactorOnLadder: true });
    player.locate(0, 0);
    player._realX = 0; player._realY = 0;
    for (let i = 0; i < 200; i++) c.ReactorPhysics.update(player);
    assert.equal(player._reactorAlt, 0);
    assert.equal(player._reactorOnLadder, false);
    assert.deepEqual(hurt, [], 'no fall from the roof it left');
});

test('a follower waiting on a ladder keeps no character of its own: the save stays flat', () => {
    const c = gameSandbox();
    const follower = Object.assign(new c.Game_Follower(), { x: 5, y: 6, _reactorAlt: 0 });
    const player = Object.assign(new c.Game_Player(), { x: 5, y: 5, _reactorAlt: 6, followers: () => ({ _data: [follower] }) });
    c.$gamePlayer = player;
    c.$dataMap = {};
    c.Reactor3D = { ladderAt: (m, x, y) => (x === 5 && y === 6 ? { dir: 8, bottom: 0, top: 6 } : null) };
    follower.chaseCharacter(player);
    assert.equal(follower.chased, undefined, 'still climbing: waits');
    assert.doesNotThrow(() => JSON.stringify(player, (k, v) => (k === 'followers' ? undefined : v)));
    assert.equal(typeof follower._reactorChaseLater, 'boolean');
});

test('a map set to jump jumps where the project switches jumping off, and one set off does not', () => {
    const on = sandbox({ reactorControls: { jump: false } }, { jump: true });
    assert.equal(on.ReactorPhysics.jumpAllowed(), true);
    on.ReactorControls.setField3D(true);
    assert.equal(on.Input.keyMapper[32], 'jump', 'and its keys jump there');
    assert.equal(sandbox({ reactorControls: { jump: false } }).ReactorPhysics.jumpAllowed(), false, 'project default: off');
    assert.equal(sandbox({}, { jump: false }).ReactorPhysics.jumpAllowed(), false, 'the map says off');
    assert.equal(sandbox({}, { jump: true, jumpHeight: 0 }).ReactorPhysics.jumpAllowed(), false, 'no height, no jump');
});

test('the menu stays shut while a fatal fall holds the game over', () => {
    const c = sandbox();
    vm.runInContext(`
        class Scene_Map { update() {} checkGameover() {} isMenuEnabled() { return true; } }
        globalThis.Scene_Map = Scene_Map;
    `, c);
    vm.runInContext(read('runtime/reactor_physics.js'), c);
    c.$gameTemp = {};
    const scene = new c.Scene_Map();
    assert.equal(scene.isMenuEnabled(), true);
    c.$gameTemp._reactorFatalFall = { frame: 1 };
    assert.equal(scene.isMenuEnabled(), false, 'no menu (or save) over the limp party');
});

test('a jump to a ladder takes hold of it as the rise ends, and holds there; under its foot nothing is held', () => {
    const c = sandbox();
    c.Graphics = { frameCount: 100 };
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ceilingAt: () => Infinity,
        ladderAt: (m, x, y) => (x === 5 && y === 6 ? { dir: 8, bottom: 2, top: 8 } : null) };
    c.$dataMap = { width: 10, height: 10, reactor3d: {} };
    const P = c.ReactorPhysics;
    // A ladder whose foot hangs two tiles up: off the ground, out of reach of a walk.
    const who = { x: 5, y: 6, _realX: 5, _realY: 6, _reactorGround: 0, _reactorAlt: 0 };
    assert.equal(P.ladderInReach(who), null, 'on the ground nothing is caught');
    who._reactorVz = 0.3; who._reactorLeap = true; who._reactorJumped = true; who._reactorAlt = 0.5; who._reactorAir = 0.5;
    assert.equal(P.ladderInReach(who), null, 'still rising, the jump goes on');
    who._reactorVz = -0.01; who._reactorLeap = false; who._reactorAlt = 2.6; who._reactorAir = 2.6; who._reactorPeak = 2.7;
    const ladder = P.ladderInReach(who);
    assert.ok(ladder, 'at the top of the jump, between its foot and its top');
    P.grabLadder(who, ladder);
    assert.equal(who._reactorOnLadder, true);
    assert.equal(who._reactorPeak, undefined, 'a fall onto a ladder hurts nobody');
    for (let i = 0; i < 30; i++) P.update(who);
    assert.ok(Math.abs(who._reactorAlt - 2.6) < 1e-6, 'held where it took hold');
    who._reactorOnLadder = false; who._reactorVz = -0.01; who._reactorAir = 2.6;
    who._reactorAlt = 1.5;
    assert.equal(P.ladderInReach(who), null, 'under its foot there is nothing to hold');
});

test('climbing down a ladder into the map under, the followers not on it yet come down it in turn, never over the hole', () => {
    // Owner, 2026-12-16: down from the Lake road into the Reactor room the followers "fall down the hole", and
    // "teleport to be underneath me on the ladder instead of climbing down from above".
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    c.Game_Followers = { APPEAR_FRAMES: 16 };
    const located = [];
    c.Game_CharacterBase = { prototype: { locate(x, y) { this.x = x; this.y = y; located.push([x, y]); } } };
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ladderAt: (m, x, y) => (x === 2 && y === 8 ? { dir: 4, bottom: 0, top: 27 } : null) };
    c.$dataMap = { reactor3d: {} };
    const make = (x, y, extra) => Object.assign(new Game_Follower(), { x, y, _reactorAlt: 26.8, isVisible() { return !this._rrLadderQueue; }, setDirection() {}, setOpacity() {} }, extra);
    const first = make(2, 8, { _reactorOnLadder: true, _reactorAlt: 26.9 });
    const second = make(2, 9), third = make(3, 7);
    const player = { x: 2, y: 8, _reactorAlt: 24.4, _reactorOnLadder: true, followers: () => ({ _data: [first, second, third] }) };
    c.$gamePlayer = player;
    const P = c.ReactorPhysics;
    assert.equal(P.queueLadder(player, 'below'), 2, 'the two still on the floor up there wait; the one on the ladder climbs on');
    assert.ok(second._rrLadderQueue && third._rrLadderQueue && !first._rrLadderQueue);
    assert.equal(P.ladderQueueWaits(second), true, 'the one before it is not a body length under the top yet');
    first._reactorAlt = 27 - P.LADDER_GAP - 0.1;
    player._reactorAlt = first._reactorAlt - P.LADDER_GAP;
    assert.equal(P.ladderQueueWaits(third), true, 'the third waits for the second, still queued');
    assert.equal(P.ladderQueueWaits(second), false, 'its turn');
    assert.deepEqual([second.x, second.y, second._reactorAlt, second._reactorOnLadder], [2, 8, 27, true], 'on the ladder at its top, holding it');
    assert.equal(second._rrAppear, 16, 'coming into sight');
    // A leader at the ladder's foot that has let go still holds its place: the one behind stays a body length up.
    Object.assign(first, { _reactorOnLadder: false, _reactorAlt: 0 });
    Object.assign(second, { _reactorAlt: 5 });
    assert.ok(Math.abs(P.followerLadderTarget(second).target - P.LADDER_GAP) < 1e-9);
    assert.match(read('runtime/reactor_objects_map.js'), /this\._followers\.rrShift\(-ox, -oy, level\.rise, opening \|\| null\);\n\s+\/\/ Crossed on a ladder[^\n]*\n\s+if \(typeof ReactorPhysics !== "undefined" && ReactorPhysics\.queueLadder\) ReactorPhysics\.queueLadder\(this, level\.side\);/);
    assert.match(read('runtime/reactor_objects_followers.js'), /if \(follower\._rrLadderQueue\) return true;/, 'a queued follower is not seen');
});

test('a ladder two tiles wide is one ladder: the party takes it in turn, a body length apart, its leader first', () => {
    // Owner, 2026-12-16: on the Reactor room's ladder (two tiles side by side, climbed west) the squad climbed at
    // the same time, clipped through each other and passed the player: the rules judged by cell.
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    const ladders = { '2,7': { dir: 4, bottom: 0, top: 27 }, '2,8': { dir: 4, bottom: 0, top: 27 }, '2,10': { dir: 4, bottom: 0, top: 27 }, '3,8': { dir: 8, bottom: 0, top: 5 } };
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ladderAt: (m, x, y) => ladders[x + ',' + y] || null };
    c.$dataMap = { reactor3d: {} };
    const first = Object.assign(new Game_Follower(), { x: 3, y: 7, _reactorAlt: 0, isVisible: () => true });
    const second = Object.assign(new Game_Follower(), { x: 4, y: 7, _reactorAlt: 0, isVisible: () => true });
    const player = { x: 2, y: 8, _reactorAlt: 1, _reactorOnLadder: true, followers: () => ({ _data: [first, second] }) };
    c.$gamePlayer = player;
    const P = c.ReactorPhysics;
    assert.equal(P.sameLadder(2, 7, 2, 8), true, 'side by side across its width');
    assert.equal(P.sameLadder(2, 8, 2, 10), false, 'a gap between them: two ladders');
    assert.equal(P.sameLadder(2, 8, 3, 8), false, 'climbed another way');
    assert.equal(P.ladderStepWaits(first, 2, 7), true, 'the player holds the tile beside it a tile up: it would climb in the player');
    player._reactorAlt = P.LADDER_GAP + 0.1;
    assert.equal(P.ladderStepWaits(first, 2, 7), false, 'a body length up: its turn');
    // The second waits for the first, standing by the foot and not yet on the ladder, though there is room.
    Object.assign(first, { x: 3, y: 8 });
    assert.equal(P.ladderStepWaits(second, 2, 7), true, 'its leader goes first');
    Object.assign(first, { x: 2, y: 7, _reactorOnLadder: true, _reactorAlt: P.LADDER_GAP + 0.2 });
    Object.assign(second, { x: 3, y: 7 });
    assert.equal(P.ladderStepWaits(second, 2, 8), false, 'its leader is a body length up the other tile');
    // On the other tile from its leader, it climbs to a body length under it, not to it.
    Object.assign(second, { x: 2, y: 8, _reactorOnLadder: true, _reactorAlt: 0 });
    assert.ok(Math.abs(P.followerLadderTarget(second).target - 0.2) < 1e-9, 'a body length under its leader on the tile beside it');
});

test('a follower steps onto a ladder only a body length from whoever of the party holds it, and climbs at the player\'s pace', () => {
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    c.Reactor3D = { isMap3D: () => true, TERRAIN_SLOPE_LIMIT: 0.75, groundHeightAt: () => 0, ladderAt: (m, x, y) => (x === 5 && y === 6 ? { dir: 8, bottom: 0, top: 9 } : null) };
    c.$dataMap = { reactor3d: {} };
    const follower = Object.assign(new Game_Follower(), { x: 5, y: 7, _reactorAlt: 0, isVisible: () => true });
    const second = Object.assign(new Game_Follower(), { x: 5, y: 8, _reactorAlt: 0, isVisible: () => true });
    const player = { x: 5, y: 6, _reactorAlt: 0.4, _reactorOnLadder: true, followers: () => ({ _data: [follower, second] }) };
    c.$gamePlayer = player;
    const P = c.ReactorPhysics;
    assert.equal(P.ladderStepWaits(follower, 5, 6), true, 'the player is just off the foot: the follower would stand in it');
    player._reactorAlt = P.LADDER_GAP + 0.1;
    assert.equal(P.ladderStepWaits(follower, 5, 6), false, 'a body length up: room under it');
    assert.equal(P.ladderStepWaits(follower, 5, 5), false, 'no ladder there');
    // On the ladder now, the next follower waits for it in turn.
    Object.assign(follower, { y: 6, _reactorOnLadder: true, _reactorAlt: 0.2 });
    assert.equal(P.ladderStepWaits(second, 5, 6), true);
    player._reactorOnLadder = false;
    // As fast as the player climbs, no faster.
    Object.assign(follower, { _realX: 5, _realY: 6, _reactorGround: 0, _reactorAlt: 0, direction: () => 8, isMoving: () => false, setDirection() {} });
    Object.assign(player, { y: 5, _reactorAlt: 9 });
    P.update(follower);
    assert.ok(Math.abs(follower._reactorAlt - P.LADDER_SPEED) < 1e-9, `${follower._reactorAlt}`);
    const physics = read('runtime/reactor_physics.js');
    assert.match(physics, /Game_Follower\.prototype\.moveStraight = function\(d\) \{\n\s+if \(typeof \$gameMap !== "undefined" && ReactorPhysics\.ladderStepWaits\(this/);
    assert.match(physics, /const reaching = forward > 0|if \(up && !this\._reactorOnLadder && ReactorPhysics\.isAirborne\(this\)\) \{\n\s+const reach = ReactorPhysics\.ladderInReach\(this\);\n\s+if \(reach\) ReactorPhysics\.grabLadder\(this, reach\);/);
    assert.match(read('runtime/reactor_3d.js'), /if \(forward && \(this\._reactorOnLadder \|\| reaching\) && Reactor3D\.ladderAt/);
});

test('a falling body can steer within a multi-tile level opening or onto a ladder in reach, but not across a 1-tile floor pit', () => {
    const c = sandbox();
    c.Reactor3D = {
        isMap3D: () => true,
        TERRAIN_SLOPE_LIMIT: 0.75,
        groundHeightAt: () => 0,
        ladderAt: (m, x, y) => (x === 25 && y === 25 ? { dir: 2, bottom: 0, top: 27 } : null),
        levelOpening: (m, side, x, y) => (side === 'below' && x >= 24 && x < 27 && y >= 23 && y < 26 ? { map: 12 } : null)
    };
    c.$dataMap = { width: 50, height: 50, reactor3d: {} };
    const P = c.ReactorPhysics;
    const faller = { x: 25, y: 23, _realX: 25, _realY: 23, _reactorGround: -20, _reactorAlt: 15, _reactorAir: 35, _reactorVz: -0.8, _reactorJumped: false };
    assert.equal(P.fellOff(faller), true);
    assert.equal(P.canSteerFall(faller, 25, 23, 25, 24), true, 'can steer inside a multi-tile opening toward the ladder');
    assert.equal(P.canSteerFall(faller, 25, 24, 25, 25), true, 'can steer onto the ladder tile in reach');
    assert.equal(P.canSteerFall(faller, 25, 23, 25, 22), false, 'cannot step out of the opening onto solid floor');
    // Beside a ladder outside any opening: can steer onto the ladder while in its height band, not above/below it.
    assert.equal(P.canSteerFall(faller, 24, 25, 25, 25), true);
    faller._reactorAlt = 30;
    assert.equal(P.canSteerFall(faller, 25, 26, 25, 25), false, 'above the ladder top and outside the opening');
    P.FALL_STEER_LADDER = false;
    faller._reactorAlt = 15;
    assert.equal(P.canSteerFall(faller, 25, 23, 25, 24), false, 'kill switch disables fall steering');
});

test('trailing followers on a through-level ladder keep climbing to the rim and never step off mid-shaft', () => {
    const c = sandbox();
    class Game_Follower {}
    c.Game_Follower = Game_Follower;
    const throughLadder = { dir: 4, bottom: -5, top: 22, through: 1 };
    c.Reactor3D = {
        isMap3D: () => true,
        TERRAIN_SLOPE_LIMIT: 0.75,
        groundHeightAt: (m, x, y) => (x < 97 ? 21.8 : -5),
        ladderAt: (m, x, y) => (x === 97 && y === 54 ? throughLadder : null)
    };
    c.$dataMap = { reactor3d: {} };
    const f0 = Object.assign(new Game_Follower(), { x: 97, y: 54, _reactorAlt: 13.8, _reactorOnLadder: true, isVisible: () => true });
    const f1 = Object.assign(new Game_Follower(), { x: 97, y: 54, _reactorAlt: 10.8, _reactorOnLadder: true, isVisible: () => true });
    // Leader stepped off the rim and walked downhill below ladder.top (alt = 15.5 < 22).
    const player = { x: 90, y: 50, _reactorAlt: 15.5, _reactorOnLadder: false, followers: () => ({ _data: [f0, f1] }) };
    c.$gamePlayer = player;
    const P = c.ReactorPhysics;
    assert.equal(P.followerLadderTarget(f0).target, 22, 'climbs all the way to the rim even when leader walked downhill');
    assert.equal(P.followerClimbing(f0), true);
    // f1 is holding exactly LADDER_GAP below f0 on the same ladder mid-shaft: still climbing, must not step off.
    assert.ok(Math.abs(f1._reactorAlt - P.followerLadderTarget(f1).target) < 0.05);
    assert.equal(P.followerClimbing(f1), true, 'mid-shaft follower spacing behind another climber stays climbing');
});

test('a follower approaching a climbing leader routes around solid walls instead of walking through them', () => {
    const c = gameSandbox();
    // Alcove walls like Map 1: south wall at y=10 (x=0..4), west wall at x=0..1 (y=6..10), north wall at y=6 (x=0..4).
    const isWall = (x, y) => (x < 0 || y < 0 || x >= 12 || y >= 14)
        || (x <= 1 && y >= 6 && y <= 10)
        || (x <= 4 && (y === 6 || y === 10));
    const stepXY = (x, y, d) => [x + (d === 6 ? 1 : d === 4 ? -1 : 0), y + (d === 2 ? 1 : d === 8 ? -1 : 0)];
    c.$dataMap = { width: 12, height: 14, reactor3d: {} };
    c.$gameMap = {
        roundXWithDirection: (x, d) => stepXY(x, 0, d)[0],
        roundYWithDirection: (y, d) => stepXY(0, y, d)[1]
    };
    c.Reactor3D = {
        isMap3D: () => true,
        hasPieces: () => false,
        TERRAIN_SLOPE_LIMIT: 0.75,
        groundHeightAt: () => 0,
        ladderAt: (m, x, y) => (x === 2 && y === 8 ? { dir: 4, bottom: 0, top: 26 } : null)
    };
    const bfsDir = (sx, sy, gx, gy, canPass) => {
        const seen = new Set([`${sx},${sy}`]);
        const q = [];
        for (const d of [2, 4, 6, 8]) {
            if (!canPass(sx, sy, d)) continue;
            const [nx, ny] = stepXY(sx, sy, d);
            if (nx === gx && ny === gy) return d;
            seen.add(`${nx},${ny}`);
            q.push([nx, ny, d]);
        }
        while (q.length) {
            const [cx, cy, first] = q.shift();
            for (const d of [2, 4, 6, 8]) {
                if (!canPass(cx, cy, d)) continue;
                const [nx, ny] = stepXY(cx, cy, d);
                const k = `${nx},${ny}`;
                if (seen.has(k)) continue;
                if (nx === gx && ny === gy) return first;
                seen.add(k);
                q.push([nx, ny, first]);
            }
        }
        return 0;
    };
    const follower = Object.assign(new c.Game_Follower(), {
        x: 3, y: 11, _realX: 3, _realY: 11, _through: true, _reactorGround: 0, _reactorAlt: 0, _moved: false,
        isVisible: () => true,
        deltaXFrom(tx) { return this.x - tx; },
        deltaYFrom(ty) { return this.y - ty; },
        canPass(x, y, d) {
            if (this._through) return true;
            const [nx, ny] = stepXY(x, y, d);
            return !isWall(nx, ny);
        },
        findDirectionTo(gx, gy) { return bfsDir(this.x, this.y, gx, gy, (x, y, d) => this.canPass(x, y, d)); },
        setMovementSuccess(ok) { this._moved = !!ok; },
        isMovementSucceeded() { return this._moved; },
        moveStraight(d) {
            const [nx, ny] = stepXY(this.x, this.y, d);
            this.x = nx; this.y = ny; this._realX = nx; this._realY = ny; this._moved = true;
        }
    });
    const player = Object.assign(new c.Game_Player(), {
        x: 2, y: 8, _realX: 2, _realY: 8, _reactorAlt: 10, _reactorOnLadder: true,
        followers: () => ({ _data: [follower] })
    });
    c.$gamePlayer = player;
    const visited = [];
    for (let i = 0; i < 16 && (follower.x !== 2 || follower.y !== 8); i++) {
        follower.update();
        visited.push([follower.x, follower.y]);
        assert.equal(isWall(follower.x, follower.y), false, `step ${i} must never enter wall tile (${follower.x},${follower.y})`);
    }
    assert.deepEqual([follower.x, follower.y], [2, 8], `reached ladder cleanly around wall via ${JSON.stringify(visited)}`);
    assert.equal(follower._through, true, 'restores _through after checking passability');
});

test('a blocked follower approaching a climbing leader throttles failed findDirectionTo retries', () => {
    const c = gameSandbox();
    c.$dataMap = { width: 12, height: 14, reactor3d: {} };
    c.$gameMap = { roundXWithDirection: x => x, roundYWithDirection: y => y };
    c.Reactor3D = {
        isMap3D: () => true,
        hasPieces: () => false,
        TERRAIN_SLOPE_LIMIT: 0.75,
        groundHeightAt: () => 0,
        ladderAt: (m, x, y) => (x === 2 && y === 8 ? { dir: 4, bottom: 0, top: 26 } : null)
    };
    let searches = 0;
    const follower = Object.assign(new c.Game_Follower(), {
        x: 5, y: 11, _realX: 5, _realY: 11, _through: true, _reactorGround: 0, _reactorAlt: 0,
        isVisible: () => true,
        deltaXFrom(tx) { return this.x - tx; },
        deltaYFrom(ty) { return this.y - ty; },
        canPass() { return false; },
        findDirectionTo() { searches++; return 0; },
        setMovementSuccess() {},
        isMovementSucceeded() { return false; },
        moveStraight() {}
    });
    c.$gamePlayer = Object.assign(new c.Game_Player(), {
        x: 2, y: 8, _realX: 2, _realY: 8, _reactorAlt: 10, _reactorOnLadder: true,
        followers: () => ({ _data: [follower] })
    });
    for (let i = 0; i < 24; i++) follower.update();
    assert.equal(searches, 2, 'throttles unreachable ladder pathfinding instead of running every frame');
});
