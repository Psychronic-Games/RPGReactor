'use strict';
// Ground vehicle aiming, tank turret rotation, and tank main-barrel hardpoint mounting:
// 1. Third-person & first-person ground camera ray (`aimGroundGuns`) matches Three.js camera forward
//    at every compass yaw and pitch (including pitching upward past the horizon).
// 2. Tank turret (`applyTurretYaw`) pivots around the turret body ring (not dragged down the cannon barrel),
//    persists after `applyModelAnimation` resets non-animated meshes, excludes turret/cannon parts from StillParts,
//    and rotates turret-mounted secondary hardpoints with the turret.
// 3. `Combat.mount` skips gluing a redundant second 3D weapon model onto a tank's built-in main cannon barrel
//    (hardpoint 0) while still mounting secondary tank roof hardpoints and motorcycle fairing cannons.
// 4. Firing from a tank or motorcycle fires accurately along the camera aim direction (horizontal, elevated,
//    and ground/target intersections), never inverted toward -Z or driven straight underground at default pitch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const THREE = require('three');
const { boardWorld, bike, BIKE_MODEL, DEG } = require('./helpers/vehicles-board-world.cjs');

const rootDir = path.resolve(__dirname, '..', '..');
const combatSource = fs.readFileSync(path.join(rootDir, 'runtime', 'reactor_vehicles_combat.js'), 'utf8');
const feelSource = fs.readFileSync(path.join(rootDir, 'runtime', 'reactor_vehicles_feel.js'), 'utf8');
const veh3dSource = fs.readFileSync(path.join(rootDir, 'runtime', 'reactor_3d_vehicles.js'), 'utf8');

const tankType = (id = 8) => ({
    id, name: 'Ironclad Tank', kind: 'tank', medium: 'ground', classId: 1, rider: 'inside',
    equips: [65, 66, null],
    handling: { speed: 11, turnCircle: 1 },
    body: { height: 5, radius: 3 },
    camera: { minDistance: 19 },
    model: { name: BIKE_MODEL, file: 'test-tank', size: 15 }
});

const bikeType = (id = 1) => ({
    id, name: 'Motorcycle', kind: 'motorcycle', medium: 'ground', classId: 1, rider: 'seat',
    equips: [66, null, null],
    handling: { speed: 20, turnCircle: 3 },
    body: { height: 2, radius: 1 },
    model: { name: BIKE_MODEL, file: 'test-bike', size: 4 }
});

function groundWorld({ type, yaw = 90, at = [134, 136], extras = [], groundFn = null } = {}) {
    const vehicles = [bike(26, at[0], at[1], { type: type.id, yaw })].concat(extras);
    const w = boardWorld({
        width: 300, height: 300,
        types: (() => { const arr = []; arr[type.id] = type; return arr; })(),
        vehicles,
        prepare(map, ctx) {
            ctx.THREE = THREE;
            ctx.$dataWeapons = ctx.$dataWeapons || [];
            ctx.$dataWeapons[65] = { id: 65, name: 'Railgun Cannons', etypeId: 1, wtypeId: 1, traits: [], params: [0, 0, 10, 0, 0, 0, 0, 0], rrBattle: { fireRate: 7.5, projectile: 'bolt', spread: 0, range: { min: 1, max: 30 } } };
            ctx.$dataWeapons[66] = { id: 66, name: 'Twin Bike Cannons', etypeId: 1, wtypeId: 1, traits: [], params: [0, 0, 8, 0, 0, 0, 0, 0], rrBattle: { fireRate: 6, projectile: 'bolt', spread: 0, range: { min: 1, max: 20 } } };
            ctx.DataManager = ctx.DataManager || {};
            ctx.DataManager.isWeapon = item => !!(item && item.etypeId === 1);
            if (groundFn) ctx.Reactor3D.groundHeightAt = groundFn;
            ctx.Reactor3D.isMap3D = () => true;
            if (!ctx.ReactorVehicles.Feel || !ctx.ReactorVehicles.Feel.camera) vm.runInContext(feelSource, ctx, { filename: 'reactor_vehicles_feel.js' });
            vm.runInContext(combatSource, ctx, { filename: 'reactor_vehicles_combat.js' });
        }
    });
    vm.runInContext('Math.random = () => 0.5;', w);
    w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: 'thirdPerson' });
    w.stand(at[0] - 2, at[1], 6);
    assert.equal(w.board(26), true, 'boarded ground vehicle');
    w.run(1);
    const ev = w.vehicle(26);
    const battler = w.ReactorVehicles.battler(ev);
    const eqList = (type.equips || []).map(wid => wid ? w.$dataWeapons[wid] : null);
    battler.equips = () => eqList;
    battler.weapons = () => eqList.filter(Boolean);
    w.C = w.ReactorVehicles.Combat;
    w.F = w.ReactorVehicles.Feel;
    const craft = w.C.crafts().find(c => c.event === ev);
    if (craft) { craft.battler = battler; craft.asked = true; w.C.gunOf(craft); }
    assert.equal(w.C.isArmed(ev), true, 'ground vehicle is armed');
    w.run(1);
    w.pad = values => { w.Input.padAnalog = Object.assign({ lx: 0, ly: 0, rx: 0, ry: 0, lt: 0, rt: 0 }, values || {}); };
    w.pad();
    return w;
}

test('aimGroundGuns forward ray matches camera.getWorldDirection across all compass headings, upward pitch, and first-person', () => {
    const w = groundWorld({ type: tankType(8), yaw: 90 });
    w.Reactor3D.aimCamera = function(cam, focus, opts) {
        const pitch = ((opts.pitch ?? 55) * Math.PI) / 180;
        const yaw = ((opts.yaw || 0) * Math.PI) / 180;
        const distance = opts.distance || 19;
        const cx = focus.x + 0.5, cy = focus.y || 0, cz = focus.z + 0.5;
        cam.position.set(cx - Math.sin(yaw) * Math.cos(pitch) * distance, cy + Math.sin(pitch) * distance, cz + Math.cos(yaw) * Math.cos(pitch) * distance);
        cam.lookAt(cx, cy, cz);
        cam.updateMatrixWorld();
    };
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 500);
    const live = { camera, cameraCurrent: { mode: 'thirdPerson', x: 134, y: 1, z: 136, pitch: 15, yaw: 0, distance: 19, fov: 45 } };
    const spriteset = { _reactor3d: live };
    const want = new THREE.Vector3();

    const cases = [
        { mode: 'thirdPerson', yaw: 0, pitch: 15 },
        { mode: 'thirdPerson', yaw: 90, pitch: 15 },
        { mode: 'thirdPerson', yaw: 180, pitch: 15 },
        { mode: 'thirdPerson', yaw: 270, pitch: 15 },
        { mode: 'thirdPerson', yaw: 135, pitch: -25 }, // looking UP past horizon!
        { mode: 'thirdPerson', yaw: 225, pitch: -40 },
        { mode: 'firstPerson', yaw: 180, pitch: -15 }
    ];

    for (const c of cases) {
        live.cameraCurrent.mode = c.mode;
        live.cameraCurrent.yaw = c.yaw;
        live.cameraCurrent.pitch = c.pitch;
        w.$gameMap._reactorCamera3d = w.Reactor3D.Camera.normalizeState({ mode: c.mode });
        w.F.camera.yaw = c.yaw;
        w.F.camera.wrote = c.yaw;
        // Place camera at this orientation as Reactor3D.Camera.update would.
        const yawRad = c.yaw * DEG, pitchRad = c.pitch * DEG;
        camera.position.set(134.5 - Math.sin(yawRad) * 19, 1 + Math.max(0, Math.sin(pitchRad) * 19), 136.5 + Math.cos(yawRad) * 19);
        camera.lookAt(
            camera.position.x + Math.sin(yawRad) * Math.cos(pitchRad),
            camera.position.y - Math.sin(pitchRad),
            camera.position.z - Math.cos(yawRad) * Math.cos(pitchRad)
        );
        camera.updateMatrixWorld();

        w.Reactor3D.Camera.update(spriteset);
        camera.getWorldDirection(want);

        const aim = w.C.aim;
        assert.equal(aim.on, true, `aim.on active for ${c.mode} yaw=${c.yaw} pitch=${c.pitch}`);
        assert.equal(aim.ray, true, `aim.ray active for ${c.mode} yaw=${c.yaw} pitch=${c.pitch}`);
        assert.ok(Math.abs(aim.dx - want.x) < 1e-5, `dx mismatch at yaw=${c.yaw} pitch=${c.pitch}: got ${aim.dx}, want ${want.x}`);
        assert.ok(Math.abs(aim.dy - want.y) < 1e-5, `dy mismatch at yaw=${c.yaw} pitch=${c.pitch}: got ${aim.dy}, want ${want.y}`);
        assert.ok(Math.abs(aim.dz - want.z) < 1e-5, `dz mismatch at yaw=${c.yaw} pitch=${c.pitch}: got ${aim.dz}, want ${want.z}`);
    }
});

test('tank turret pivots around turret body ring (not barrel midpoint) and rotates roof hardpoint mounts together', () => {
    const ctx = vm.createContext({ THREE, Math, Number, Array, Object, Set, Map, WeakMap, Float32Array, Float64Array, Int32Array, Uint8Array, Reactor3D: {} });
    vm.runInContext(veh3dSource, ctx, { filename: 'reactor_3d_vehicles.js' });
    const V2 = ctx.Reactor3D.Vehicles;

    // Build an Ironclad-Tank-like object: Hull + Turret (z in [-1.34, 1.05]) + Fittings Turret (long barrel z in [-1.35, 3.55]) + Glass Turret.
    const root = new THREE.Group();
    root.position.set(134.5, 0, 136.5);
    root.rotation.y = Math.PI / 2;
    const inner = new THREE.Group();
    root.add(inner);

    const makeBoxMesh = (name, x0, x1, y0, y1, z0, z1) => {
        const g = new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0);
        g.translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2);
        const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial());
        m.name = name;
        return m;
    };
    const hull = makeBoxMesh('Hull', -1, 1, 0.45, 1.23, -2.02, 2.03);
    const turret = makeBoxMesh('Turret', -0.84, 0.84, 1.12, 1.82, -1.34, 1.05);
    const fittings = makeBoxMesh('Fittings Turret', -0.95, 0.95, 1.14, 1.85, -1.35, 3.55);
    const glass = makeBoxMesh('Glass Turret', -0.05, 0.6, 1.65, 1.76, -0.68, 0.31);
    inner.add(hull, turret, fittings, glass);

    // Apply +90 deg clockwise turret yaw.
    V2.applyTurretYaw(root, Math.PI / 2);
    const info = root.__rrTurretInfo;
    assert.ok(info && info.nodes.length === 3, 'detected Turret, Fittings Turret, Glass Turret');

    // Pivot must be Turret's center z = (-1.34 + 1.05) / 2 = -0.145, NOT the barrel-skewed union midpoint (+1.10)!
    const turretEntry = info.nodes.find(n => n.node === turret);
    assert.ok(Math.abs(turretEntry.pivot.z - (-0.145)) < 0.02, `pivot.z should be near -0.145, got ${turretEntry.pivot.z}`);
    assert.ok(Math.abs(turretEntry.pivot.x) < 0.02, `pivot.x should be near 0, got ${turretEntry.pivot.x}`);

    // Verify cannon tip (0, 1.37, 3.55) rotated by -PI/2 around pivot (0, 1.47, -0.145) points along -X in model space.
    fittings.updateMatrix();
    const tip = new THREE.Vector3(0, 1.37, 3.55).applyMatrix4(fittings.matrix);
    assert.ok(Math.abs(tip.x - (-3.695)) < 0.05, `rotated barrel tip x expected ~-3.695, got ${tip.x}`);
    assert.ok(Math.abs(tip.z - (-0.145)) < 0.05, `rotated barrel tip z expected ~-0.145, got ${tip.z}`);

    // Hull stays completely untouched.
    assert.equal(hull.quaternion.angleTo(new THREE.Quaternion()), 0, 'hull must not rotate with turret');

    // Async secondary roof railgun registered after turret already turned snaps immediately to the rotated turret.
    const roofGun = new THREE.Group();
    roofGun.name = 'hardpoint-1';
    roofGun.position.set(-0.34, 1.785, 0.5);
    root.add(roofGun);
    V2.registerTurretMount(root, roofGun);
    assert.equal(roofGun.userData.__rrTurretMount, true);
    // Relative to pivot (0, ~, -0.145), rest offset is (-0.34, _, +0.645). Rotated -PI/2 around +Y -> (-0.645, _, -0.34).
    assert.ok(Math.abs(roofGun.position.x - (-0.645)) < 0.05, `roof gun x should follow turret, got ${roofGun.position.x}`);
    assert.ok(Math.abs(roofGun.position.z - (-0.145 - 0.34)) < 0.05, `roof gun z should follow turret, got ${roofGun.position.z}`);

    // Force re-apply after an animation pass resets turret meshes back to identity (as applyModelAnimation does).
    turret.position.set(0, 0, 0);
    turret.quaternion.identity();
    fittings.position.set(0, 0, 0);
    fittings.quaternion.identity();
    V2.applyTurretYaw(root, Math.PI / 2, true);
    fittings.updateMatrix();
    const tipAfter = new THREE.Vector3(0, 1.37, 3.55).applyMatrix4(fittings.matrix);
    assert.ok(Math.abs(tipAfter.x - (-3.695)) < 0.05, 'force re-apply restores turret rotation after applyModelAnimation');
});

test('Combat.mount omits redundant railgun on tank main cannon barrel (hardpoint 0) while mounting roof gun and motorcycle cannons', async () => {
    const w = groundWorld({ type: tankType(8), yaw: 90 });
    const tankCraft = w.C.crafts().find(c => c.event === w.vehicle(26));
    assert.ok(tankCraft, 'tank craft gathered');

    const loaded = [];
    const registerCalls = [];
    const sceneParent = new THREE.Group();
    const tankObj = new THREE.Group();
    tankObj.__reactorVehicle = { kind: 'tank', f: [0, 0, 1], hardpoints: [{ slot: 0, at: [0, 1.37, 3.6] }, { slot: 1, at: [-0.34, 1.785, 0.5] }] };
    sceneParent.add(tankObj);

    w.Reactor3D.databaseModelSpec = (section, id) => ({ name: 'Weapons/Railgun Rifle', ext: '.glb', file: 'Railgun-Rifle', size: 1.9, id });
    w.Reactor3D.loadModel = async (name) => { loaded.push(name); const g = new THREE.Group(); g.userData.glbSize = { x: 0.2, y: 0.3, z: 1.5 }; return g; };
    w.Reactor3D.loadModelSidecar = async () => null;
    w.Reactor3D.MapHeld = { build: () => { const g = new THREE.Group(); return g; } };
    w.Reactor3D.Vehicles = Object.assign(w.Reactor3D.Vehicles || {}, {
        pointWorld: (obj, name, out) => { out.set(0, 1.5, name === 'hard.0' ? 3.6 : 0.5); return true; },
        registerTurretMount: (obj, child) => { registerCalls.push(child.name); child.userData.__rrTurretMount = true; }
    });

    tankCraft.mounted = false;
    tankCraft.mounts.length = 0;
    w.C.mount(tankCraft, tankObj, tankObj.__reactorVehicle.hardpoints);
    await new Promise(r => setTimeout(r, 20));

    assert.equal(tankCraft.mounts.length, 1, 'tank should NOT mount a 2nd railgun on hardpoint 0 (main barrel tip)');
    assert.equal(tankCraft.mounts[0].name, 'hardpoint-1', 'only secondary roof hardpoint-1 mounts a weapon model');
    assert.deepEqual(registerCalls, ['hardpoint-1'], 'mounted roof gun registers to rotate with turret');

    // Motorcycle MUST still mount BOTH fairing hardpoints 0 and 1.
    const mw = groundWorld({ type: bikeType(1), yaw: 0 });
    const bikeCraft = mw.C.crafts().find(c => c.event === mw.vehicle(26));
    const bikeParent = new THREE.Group();
    const bikeObj = new THREE.Group();
    bikeObj.__reactorVehicle = { kind: 'motorcycle', f: [-1, 0, 0], hardpoints: [{ slot: 0, at: [-0.52, 0.98, 0.3] }, { slot: 0, at: [-0.52, 0.98, -0.3] }] };
    bikeParent.add(bikeObj);
    mw.Reactor3D.databaseModelSpec = (section, id) => ({ name: 'Weapons/Railgun Rifle', ext: '.glb', file: 'Railgun-Rifle', size: 1, id });
    mw.Reactor3D.loadModel = async () => { const g = new THREE.Group(); g.userData.glbSize = { x: 0.2, y: 0.3, z: 1.5 }; return g; };
    mw.Reactor3D.loadModelSidecar = async () => null;
    mw.Reactor3D.MapHeld = { build: () => new THREE.Group() };
    mw.Reactor3D.Vehicles = Object.assign(mw.Reactor3D.Vehicles || {}, {
        pointWorld: (obj, name, out) => { out.set(0, 1, 0.5); return true; }
    });
    bikeCraft.mounted = false;
    bikeCraft.mounts.length = 0;
    mw.C.mount(bikeCraft, bikeObj, bikeObj.__reactorVehicle.hardpoints);
    await new Promise(r => setTimeout(r, 20));
    assert.equal(bikeCraft.mounts.length, 2, 'motorcycle still mounts both fairing cannons');
});

test('tank turret slews toward South camera aim and fires bolts cleanly South and upward toward aerial targets (never underground)', () => {
    const w = groundWorld({ type: tankType(8), yaw: 90, groundFn: () => 0 });
    const ev = w.vehicle(26);
    // Aim camera South (dx=0, dz=+1) at default steep downward third-person pitch (25 deg down) from behind the tank.
    const pitch = 25 * DEG;
    const uy = -Math.sin(pitch), uz = Math.cos(pitch);
    w.C.aim.on = true;
    w.C.aim.ray = true;
    w.C.aim.ox = ev._realX + 0.5;
    w.C.aim.oy = 1 + 19 * Math.sin(pitch);
    w.C.aim.oz = ev._realY + 0.5 - 19 * Math.cos(pitch);
    w.C.aim.dx = 0; w.C.aim.dy = uy; w.C.aim.dz = uz;
    w.C.aim.x = w.C.aim.ox; w.C.aim.y = w.C.aim.oy + uy * 60; w.C.aim.z = w.C.aim.oz + uz * 60;

    // Run 45 ticks so turret rotates from East (90 deg) to South (180 deg, +90 deg relative).
    w.run(45);
    assert.ok(Math.abs(ev._rrTurretYaw - Math.PI / 2) < 0.05, `turret should rotate to +PI/2 relative (South), got ${ev._rrTurretYaw}`);

    // Now fire: bolt must travel cleanly South (+Z) and NOT dive straight into the dirt!
    w.pad({ rt: 1 });
    w.run(2);
    const live = w.C.bolts().filter(b => b.live);
    assert.ok(live.length > 0, 'tank fired at least one bolt');
    const b = live[0];
    assert.ok(b.vz > 100 && Math.abs(b.vx) < 10, `bolt should travel South (+Z), got v=(${b.vx.toFixed(1)}, ${b.vy.toFixed(1)}, ${b.vz.toFixed(1)})`);
    assert.ok(b.vy > -10, `bolt must not dive steeply underground at default 25 deg camera pitch, got vy=${b.vy.toFixed(1)}`);

    // Now pitch UP (+30 deg elevation) toward an airplane to the South.
    for (const bolt of w.C.bolts()) bolt.live = false;
    const up = 30 * DEG;
    w.C.aim.ox = ev._realX + 0.5; w.C.aim.oy = 2; w.C.aim.oz = ev._realY + 0.5 - 19;
    w.C.aim.dx = 0; w.C.aim.dy = Math.sin(up); w.C.aim.dz = Math.cos(up);
    w.C.aim.x = w.C.aim.ox; w.C.aim.y = w.C.aim.oy + Math.sin(up) * 80; w.C.aim.z = w.C.aim.oz + Math.cos(up) * 80;
    w.run(12);
    const upBolts = w.C.bolts().filter(bt => bt.live && bt.vy > 30);
    assert.ok(upBolts.length > 0, 'tank can elevate shots upward toward aerial targets');
});

test('motorcycle fires accurately toward where the camera aims (East, South, West, and off-nose targets) without slamming into the ground', () => {
    for (const [label, yawDeg, aimDx, aimDz] of [
        ['East straight', 90, 1, 0],
        ['South straight', 180, 0, 1],
        ['West straight', 270, -1, 0],
        ['East + 25deg right', 90, Math.cos(25 * DEG), Math.sin(25 * DEG)]
    ]) {
        const w = groundWorld({ type: bikeType(1), yaw: yawDeg, groundFn: () => 0 });
        const ev = w.vehicle(26);
        // Simulate typical third-person camera behind bike looking slightly down (10 deg) along (aimDx, aimDz).
        const pitch = 10 * DEG;
        const dx = aimDx * Math.cos(pitch), dy = -Math.sin(pitch), dz = aimDz * Math.cos(pitch);
        w.C.aim.on = true; w.C.aim.ray = true;
        w.C.aim.ox = ev._realX + 0.5 - aimDx * 8;
        w.C.aim.oy = 1.5 + 8 * Math.sin(pitch);
        w.C.aim.oz = ev._realY + 0.5 - aimDz * 8;
        w.C.aim.dx = dx; w.C.aim.dy = dy; w.C.aim.dz = dz;
        w.C.aim.x = w.C.aim.ox + dx * 60; w.C.aim.y = w.C.aim.oy + dy * 60; w.C.aim.z = w.C.aim.oz + dz * 60;

        w.pad({ rt: 1 });
        w.run(3);
        const live = w.C.bolts().filter(b => b.live);
        assert.ok(live.length > 0, `${label}: motorcycle fired a bolt`);
        const b = live[0];
        const hn = Math.hypot(b.vx, b.vz) || 1;
        const dot = (b.vx / hn) * aimDx + (b.vz / hn) * aimDz;
        assert.ok(dot > 0.99, `${label}: bolt horizontal direction should match aim (dot=${dot.toFixed(4)}, v=(${b.vx.toFixed(1)}, ${b.vy.toFixed(1)}, ${b.vz.toFixed(1)}))`);
        assert.ok(b.vy > -35, `${label}: bolt should not slam straight down into dirt (vy=${b.vy.toFixed(1)})`);
    }
});
