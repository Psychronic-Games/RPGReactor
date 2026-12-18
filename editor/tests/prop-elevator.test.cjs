'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const root = path.join(__dirname, '..');
global.THREE = require(path.join(root, 'node_modules', 'three'));
global.rrEscapeHtml = s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

const props = path.join(root, 'src', 'forge', 'Props');
for (const f of ['PropPaint', 'PropMesh', 'PropCatalog', 'PropModel', 'ContainerMesh', 'ContainerPaint', 'PropDisplayMotion', 'ElevatorProp']) {
    require(path.join(props, f + '.js'));
}
const Elevator = global.RRElevatorProp;
const Catalog = global.RRPropCatalog;
const Model = global.RRPropModel;
const { PNG } = require(path.join(root, 'node_modules', 'pngjs'));
const encode = t => { const p = new PNG({ width: t.width, height: t.height }); p.data = Buffer.from(t.data); return PNG.sync.write(p); };

function bounds(parts) {
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (const p of parts) {
        const P = p.positions;
        for (let i = 0; i < P.length; i += 3) {
            minX = Math.min(minX, P[i]); maxX = Math.max(maxX, P[i]);
            minY = Math.min(minY, P[i + 1]); maxY = Math.max(maxY, P[i + 1]);
            minZ = Math.min(minZ, P[i + 2]); maxZ = Math.max(maxZ, P[i + 2]);
        }
    }
    return { minX, maxX, minY, maxY, minZ, maxZ };
}

test('all 4 Elevator presets are discoverable in catalog and build walk-in cabs resting on y = 0', () => {
    const found = Catalog.grouped('elevator').flatMap(g => g.types);
    assert.ok(found.length >= 2, 'searching "elevator" finds elevator presets');
    const lifts = Catalog.grouped('lift').flatMap(g => g.types);
    assert.equal(lifts.length, 4, 'searching "lift" finds all 4 elevator & lift presets');
    for (const [id] of Elevator.FORMS) {
        const recipe = Elevator.fromPreset(id);
        const built = Model.build(recipe);
        assert.ok(built.parts.length >= 4, `${id} has multiple material parts`);
        assert.ok(built.triangles > 300 && built.triangles < 60000, `${id} triangle count reasonable (${built.triangles})`);
        const b = bounds(built.parts);
        assert.ok(Math.abs(b.minY) < 1e-3, `${id} rests cleanly on y = 0 (${b.minY})`);
        assert.ok(b.maxY >= recipe.height - 0.05, `${id} meets requested walk-in height (${b.maxY})`);
        assert.ok(built.sidecarExtra?.effects?.some(e => e.type === 'light'), `${id} emits interior ceiling light`);
    }
});

test('all wall styles, door styles, control styles, placements, indicators and hoist rigs build cleanly', () => {
    for (const [wallStyle] of Elevator.WALL_STYLES) {
        const b = Elevator.build(Elevator.normalize({ wallStyle }));
        assert.ok(b.parts.length > 0 && b.triangles > 100, `wallStyle=${wallStyle}`);
    }
    for (const [doorStyle] of Elevator.DOOR_STYLES) {
        const open = Elevator.build(Elevator.normalize({ doorStyle, doorOpen: 1 }));
        const closed = Elevator.build(Elevator.normalize({ doorStyle, doorOpen: 0 }));
        assert.ok(open.parts.length > 0 && closed.parts.length > 0, `doorStyle=${doorStyle}`);
        if (doorStyle === 'sliding') {
            const oDoor = open.parts.find(p => p.name === 'Door right');
            const cDoor = closed.parts.find(p => p.name === 'Door right');
            assert.ok(bounds([oDoor]).maxX > bounds([cDoor]).maxX + 0.1, 'sliding doors open outward when doorOpen increases');
        }
    }
    for (const [controlStyle] of Elevator.CONTROL_STYLES) {
        for (const [controlSide] of Elevator.CONTROL_SIDES) {
            const b = Elevator.build(Elevator.normalize({ controlStyle, controlSide, buttonCount: 10, emergencyStop: true }));
            assert.ok(b.parts.length > 0, `control=${controlStyle}/${controlSide}`);
            if (controlStyle === 'touch' || controlStyle === 'holo') {
                assert.ok(b.textures['elevator-panel.png'], `${controlStyle} paints keypad texture`);
            }
        }
    }
    for (const [indicatorStyle] of Elevator.INDICATOR_STYLES) {
        const b = Elevator.build(Elevator.normalize({ indicatorStyle, floorText: 'DECK 09' }));
        assert.ok(b.parts.length > 0, `indicator=${indicatorStyle}`);
        if (indicatorStyle === 'digital') assert.ok(b.textures['elevator-indicator.png'], 'digital indicator paints display texture');
    }
    for (const [hoistStyle] of Elevator.HOIST_STYLES) {
        const b = Elevator.build(Elevator.normalize({ hoistStyle }));
        assert.ok(b.parts.length > 0, `hoist=${hoistStyle}`);
    }
});

test('hollow walk-in interior and doorway stay unobstructed on all 4 presets by default (including Industrial lift)', () => {
    for (const [id] of Elevator.FORMS) {
        const r = Elevator.fromPreset(id);
        const b = Elevator.build(r);
        // Check no vertex of any solid part blocks the central walk-in path from front entrance (+z) to cab center
        for (const p of b.parts) {
            const P = p.positions;
            for (let i = 0; i < P.length; i += 3) {
                const inCenter = Math.abs(P[i]) < 0.32 && P[i + 1] > 0.16 && P[i + 1] < 1.92 && Math.abs(P[i + 2]) < 0.32;
                const inDoorway = Math.abs(P[i]) < 0.35 && P[i + 1] > 0.16 && P[i + 1] < 1.92 && P[i + 2] >= 0;
                assert.ok(!inCenter, `${id} ${p.name} must not block cab center at (${P[i].toFixed(2)}, ${P[i + 1].toFixed(2)}, ${P[i + 2].toFixed(2)})`);
                assert.ok(!inDoorway, `${id} ${p.name} must not block doorway walk-in path at (${P[i].toFixed(2)}, ${P[i + 1].toFixed(2)}, ${P[i + 2].toFixed(2)})`);
            }
        }
    }
});

test('all door styles export rigged bones, pivots, on-demand Doors open/close action rules, and previewClips', async () => {
    for (const doorStyle of ['sliding', 'scissor', 'industrial', 'forcefield']) {
        const r = Elevator.normalize({ style: doorStyle === 'industrial' ? 'industrial' : 'modern', doorStyle, animateDoors: true, castsLight: true });
        const b = Model.build(r);
        if (doorStyle === 'sliding') {
            assert.ok(b.bones.some(x => x.name === 'DoorLeft') && b.bones.some(x => x.name === 'DoorRight'), 'sliding door bones present');
        } else {
            assert.ok(b.bones.some(x => x.name === 'DoorGate'), `${doorStyle} DoorGate bone present`);
        }
        assert.equal(b.clips.length, 0, `${doorStyle} keeps clips empty so exported doors stay on-demand`);
        assert.ok(b.previewClips.some(c => c.name === 'Door cycle'), `${doorStyle} provides Door cycle previewClip`);
        const sidecar = Model.sidecar(b);
        assert.ok(sidecar.pivots && Object.keys(sidecar.pivots).length > 0, `${doorStyle} exports door pivots`);
        assert.ok(sidecar.animations?.some(a => a.name === 'Doors open' && a.trigger === 'action' && a.stay === true), `${doorStyle} exports Doors open action rule`);
        assert.ok(sidecar.animations?.some(a => a.name === 'Doors close' && a.trigger === 'action' && a.stay === true), `${doorStyle} exports Doors close action rule`);
        assert.ok(sidecar.effects?.some(e => e.type === 'light'), `${doorStyle} carries interior ceiling light`);
        const glb = await Model.toGlb(b, 'Elevator_' + doorStyle, encode);
        assert.ok(glb.byteLength > 2000, `${doorStyle} GLB exported cleanly`);
    }
});
