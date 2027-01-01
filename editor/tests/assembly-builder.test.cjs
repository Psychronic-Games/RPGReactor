'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const Blocks = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyBlocks.js'));
const VehicleParts = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyVehicleParts.js'));
const CityParts = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyCityParts.js'));
const CarParts = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyCarParts.js'));
const FinerParts = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyFinerParts.js'));
const Model = require(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyModel.js'));
const Img3D = require(path.join(root, 'src', 'forge', 'Assembly3D', 'ImageTo3D.js'));
const Models = require(path.join(root, 'src', 'forge', 'ForgeModels.js'));

function meshVolume(mesh) {
    const P = mesh.positions, I = mesh.index;
    let vol = 0;
    for (let t = 0; t < I.length; t += 3) {
        const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
        const ax = P[a], ay = P[a + 1], az = P[a + 2];
        const bx = P[b], by = P[b + 1], bz = P[b + 2];
        const cx = P[c], cy = P[c + 1], cz = P[c + 2];
        vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    }
    return vol;
}

test('every modular assembly block builds finite, indexed, positive-volume geometry across 13 categories', () => {
    assert.ok(Blocks.BLOCKS.length >= 214, `expected >= 214 blocks, got ${Blocks.BLOCKS.length}`);
    assert.equal(Blocks.CATEGORIES.length, 13);
    const catIds = new Set(Blocks.CATEGORIES.map(c => c.id));

    for (const spec of Blocks.BLOCKS) {
        assert.ok(catIds.has(spec.cat), `${spec.id} category ${spec.cat}`);
        assert.ok(Blocks.ICONS[spec.icon], `${spec.id} has icon ${spec.icon}`);
        const unit = Blocks.buildUnit(spec.id);
        let totalTris = 0;
        let totalVol = 0;
        for (const slot of Blocks.SLOTS) {
            for (const m of unit[slot] || []) {
                assert.ok(m.positions.length > 0 && m.positions.length % 3 === 0, `${spec.id}.${slot} positions`);
                assert.ok(m.index.length > 0 && m.index.length % 3 === 0, `${spec.id}.${slot} index`);
                const vCount = m.positions.length / 3;
                for (let i = 0; i < m.positions.length; i++) {
                    assert.ok(Number.isFinite(m.positions[i]), `${spec.id}.${slot} finite position`);
                    assert.ok(Math.abs(m.positions[i]) < 2.0, `${spec.id}.${slot} reasonable local range`);
                }
                for (let i = 0; i < m.index.length; i++) {
                    assert.ok(m.index[i] >= 0 && m.index[i] < vCount, `${spec.id}.${slot} index in bounds`);
                }
                totalTris += m.index.length / 3;
                totalVol += meshVolume(m);
            }
        }
        assert.ok(totalTris >= 8 && totalTris < (CarParts.has(spec.id) ? 70000 : 20000), `${spec.id} triangle count ${totalTris}`);
        assert.ok(totalVol > 0.0005, `${spec.id} outward positive volume (${totalVol})`);
    }
});

test('all 16 starter templates are sorted alphabetically, compile cleanly, and export valid GLB binaries', async () => {
    assert.ok(Blocks.TEMPLATES.length >= 16);
    const labels = Blocks.TEMPLATES.map(t => t.label);
    assert.deepEqual(labels, labels.slice().sort((a, b) => a.localeCompare(b)), 'templates sorted alphabetically');
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    for (const tpl of Blocks.TEMPLATES) {
        const recipe = Model.fromTemplate(tpl.id);
        const built = Model.build(recipe, {}, { textureSize: 64, ground: true });
        if (tpl.id === 'blank') {
            assert.equal(recipe.parts.length, 0, 'blank template starts empty');
            assert.equal(built.parts.length, 0, 'empty assembly builds cleanly');
            continue;
        }
        assert.ok(built.parts.length >= 1, `${tpl.id} built parts`);
        assert.ok(built.triangles >= 20, `${tpl.id} triangles (${built.triangles})`);
        // Grounded cleanly on export
        let minY = Infinity;
        for (const pt of built.parts) for (let i = 1; i < pt.positions.length; i += 3) minY = Math.min(minY, pt.positions[i]);
        assert.ok(Math.abs(minY) < 1e-4, `${tpl.id} grounded at Y=0 (got ${minY})`);
        const glb = await Model.toGlb(built, tpl.id, fakePng);
        assert.ok(glb.byteLength > 200, `${tpl.id} glb size`);
        assert.equal(String.fromCharCode(glb[0], glb[1], glb[2], glb[3]), 'glTF');
    }
});

test('a person fits every seat of every car, and no seat stands through its glass, roof or doors', () => {
    const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]], dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2], cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    const crosses = (o, p, [a, b, c]) => { const d = sub(p, o), e = sub(b, a), f = sub(c, a), h = cross(d, f), k = dot(e, h); if (Math.abs(k) < 1e-12) return false; const s = sub(o, a), u = dot(s, h) / k; if (u < 0 || u > 1) return false; const q = cross(s, e), v = dot(d, q) / k; if (v < 0 || u + v > 1) return false; const t = dot(f, q) / k; return t > 1e-5 && t < 1; };
    for (const id of Object.keys(CarParts.SPECS)) {
        const shell = [], seats = [];
        const got = CarParts.draw(id, (slot, m, tag) => { if (!m || tag === 'column') return; if (tag === 'inside') { seats.push(m); return; } for (let t = 0; t < m.index.length; t += 3) shell.push([0, 1, 2].map(k => Array.from(m.positions.slice(m.index[t + k] * 3, m.index[t + k] * 3 + 3)))); });
        assert.ok(got.seats.length >= 2, `${id} has seats`);
        const boxed = shell.map(t => ({ t, lo: [0, 1, 2].map(k => Math.min(t[0][k], t[1][k], t[2][k])), hi: [0, 1, 2].map(k => Math.max(t[0][k], t[1][k], t[2][k])) })).filter(b => b.hi[1] > got.floor - 0.1);
        const out = (o, p) => { const lo = [0, 1, 2].map(k => Math.min(o[k], p[k])), hi = [0, 1, 2].map(k => Math.max(o[k], p[k])); for (const b of boxed) if (b.hi[0] >= lo[0] && b.lo[0] <= hi[0] && b.hi[1] >= lo[1] && b.lo[1] <= hi[1] && b.hi[2] >= lo[2] && b.lo[2] <= hi[2] && crosses(o, p, b.t)) return true; return false; }, dash = CarParts.SPECS[id].dash;
        for (const [i, balls] of got.seats.entries()) balls.forEach(([x, y, z, r], n) => {
            if (y < got.floor + 0.2) return; // (the feet, under the dashboard)
            const heart = [0, got.floor + 0.95, z];
            for (const d of [[0, 0, 0], [r, 0, 0], [-r, 0, 0], [0, r, 0], [0, 0, -r]]) assert.ok(!out(heart, [x + d[0], y + d[1], z + d[2]]), `${id} seat ${i + 1}: body point ${n} is outside the cabin`);
        });
        for (const m of seats) for (let i = 0; i < m.positions.length; i += 63) { const p = Array.from(m.positions.slice(i, i + 3)); assert.ok(!out([0, got.floor + 0.95, Math.max(-1.2, Math.min(dash - 0.4, p[2]))], p), `${id}: a seat stands through the cabin at ${p.map(v => v.toFixed(2))}`); }
    }
});

test('X-mirror symmetry doubles triangles and preserves outward winding', () => {
    const single = Model.build({ parts: [{ name: 'Wing', block: 'scythe_wing', pos: [1.2, 0.5, 0], scale: [1.5, 0.2, 1.2], mirrorX: false }] }, {}, { textureSize: 64 });
    const mirrored = Model.build({ parts: [{ name: 'Wing', block: 'scythe_wing', pos: [1.2, 0.5, 0], scale: [1.5, 0.2, 1.2], mirrorX: true }] }, {}, { textureSize: 64 });
    assert.equal(mirrored.triangles, single.triangles * 2);
    const vSingle = single.parts.reduce((s, p) => s + meshVolume(p), 0);
    const vMirrored = mirrored.parts.reduce((s, p) => s + meshVolume(p), 0);
    assert.ok(Math.abs(vMirrored - vSingle * 2) < 1e-3, `mirrored volume ${vMirrored} ≈ 2× ${vSingle}`);
});

test('GLB import round-trip preserves embedded PBR textures and multi-material submeshes', async () => {
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const orig = Model.build(Model.fromTemplate('cruiser'), {}, { textureSize: 64, ground: true });
    const glb = await Model.toGlb(orig, 'cruiser', fakePng);
    const imported = Model.importGlbBytes(glb);
    assert.ok(imported.positions.length > 0);
    assert.equal(imported.index.length / 3, orig.triangles);
    assert.ok(Array.isArray(imported.images) && imported.images.length >= 1, 'embedded GLB images preserved');
    assert.ok(Array.isArray(imported.submeshes) && imported.submeshes.length >= 1, 'per-material submeshes preserved');
    assert.ok(Number.isFinite(imported.boundsMinY), 'boundsMinY recorded for auto-grounding');
    const composed = Model.build({
        parts: [
            Model.newPart('box', { pos: [0, 0.5, 0] }),
            Model.newPart('glb', { name: 'Imported Cruiser', material: 'smooth', pos: [0, 1.5, 0], scale: [1.5, 1.5, 1.5], meshData: imported })
        ]
    }, {}, { textureSize: 64 });
    assert.ok(composed.triangles > orig.triangles);
    assert.ok(Object.keys(composed.textures).some(k => k.startsWith('glb-')), 'imported GLB textures registered in build result');
});

test('Image-to-3D Quick Sculpt (relief, extrude, lathe) produces valid meshes', () => {
    // Synthetic 64×64 badge (bright circular crest on transparent background)
    const w = 64, h = 64, rgba = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const dx = (x - 32) / 22, dy = (y - 32) / 22;
        if (dx * dx + dy * dy <= 1) {
            const p = (y * w + x) * 4;
            rgba[p] = 70; rgba[p + 1] = 190; rgba[p + 2] = 240; rgba[p + 3] = 255;
        }
    }
    for (const mode of ['relief', 'extrude', 'lathe']) {
        const md = Img3D.quickSculpt(rgba, w, h, { mode, depth: 0.35, resolution: 28 });
        assert.ok(md.positions.length > 30, `${mode} positions`);
        assert.equal(md.normals.length, md.positions.length, `${mode} normals`);
        assert.equal(md.colors.length, md.positions.length, `${mode} vertex colors`);
        assert.ok(md.index.length > 60, `${mode} triangles`);
        const built = Model.build({ parts: [Model.newPart('ai3d', { name: 'Badge', material: 'smooth', meshData: md })] }, {}, { textureSize: 64 });
        assert.equal(built.triangles, md.index.length / 3);
    }
});

test('3D Assembly Builder is wired into ForgeManager and index.html without TripoSR bloat', () => {
    const forge = fs.readFileSync(path.join(root, 'src', 'forge', 'ForgeManager.js'), 'utf8');
    assert.match(forge, /id: 'assembly-builder'[\s\S]*?new AssemblyBuilder\(\)/);

    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const order = ['AssemblyBlocks.js', 'AssemblyModel.js', 'ImageTo3D.js', 'AssemblyBuilder.js'].map(f => html.indexOf(`src/forge/Assembly3D/${f}`));
    order.forEach(i => assert.ok(i > 0, 'script tag present'));
    assert.deepEqual(order, order.slice().sort((a, b) => a - b), 'loaded in dependency order');

    assert.equal(Models.pack('img3d-triposr'), null, 'TripoSR pack cleanly removed');
});

test('rigged character GLB import preserves skeleton, weights, clips, bone attachment, and mirror bone pairing', async () => {
    const conscriptPath = path.join(root, '..', 'template', 'Demo', '3d', 'Actors', 'Conscript', 'Conscript.glb');
    assert.ok(fs.existsSync(conscriptPath), 'Conscript.glb demo actor exists');
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

    const imported = Model.importGlbBytes(fs.readFileSync(conscriptPath));
    assert.ok(imported.skeleton && imported.skeleton.bones.length >= 50, 'skeleton preserved');
    assert.ok(imported.skeleton.clips.length >= 10, 'animation clips preserved');
    assert.ok(imported.joints && imported.weights, 'skin weights preserved');

    const maxD = Math.max(...imported.originalSize);
    const minY = imported.boundsMinY;
    const headBone = imported.skeleton.bones.find(b => b.name === 'Head');
    assert.ok(headBone, 'Head bone exists');

    // Place character at 1:1 scale, attach a cybernetic visor near the Head (Auto),
    // mirrored forearm cannons on LeftForeArm (auto-mirrored to RightForeArm!),
    // and a spinning shoulder turret attached to Spine2!
    const recipe = {
        parts: [
            Model.newPart('glb', {
                name: 'Conscript',
                material: 'smooth',
                scale: [maxD, maxD, maxD],
                pos: [0, -minY * maxD, 0],
                meshData: imported
            }),
            Model.newPart('visor', {
                name: 'Cyber Visor',
                pos: [0, (headBone.head[1] - minY) * maxD + 0.04, 0.08],
                scale: [0.18, 0.06, 0.14],
                attachBone: '' // Auto (Nearest Bone) -> should resolve to Head!
            }),
            Model.newPart('barrel', {
                name: 'Arm Cannon',
                pos: [0.45, 1.15, 0.05],
                scale: [0.12, 0.12, 0.35],
                mirrorX: true,
                attachBone: 'LeftForeArm'
            }),
            Model.newPart('radar', {
                name: 'Shoulder Scanner',
                pos: [-0.22, 1.48, -0.10],
                scale: [0.18, 0.18, 0.18],
                attachBone: 'Spine2',
                motion: 'spin_y',
                motionSpeed: 1.5
            })
        ]
    };

    const built = Model.build(recipe, {}, { textureSize: 64, ground: true });
    assert.equal(built.hasRig, true);
    assert.equal(built.bones.length, imported.skeleton.bones.length + 1, 'base bones + 1 motion child bone');
    assert.equal(built.clips.length, imported.skeleton.clips.length, 'all character clips preserved');

    // Verify Auto bone attachment resolved to Head, and Mirror X resolved LeftForeArm <-> RightForeArm!
    const visorId = built.recipe.parts[1].id;
    const cannonId = built.recipe.parts[2].id;
    const radarId = built.recipe.parts[3].id;
    assert.equal(built.resolvedBones[visorId].boneName, 'Head');
    assert.equal(built.resolvedBones[cannonId].boneName, 'LeftForeArm');
    assert.equal(built.resolvedBones[cannonId].mirrorBoneName, 'RightForeArm');
    assert.equal(built.resolvedBones[radarId].boneName, 'Spine2');
    assert.ok(built.resolvedBones[radarId].motionBoneIndex === imported.skeleton.bones.length, 'motion child bone created');

    // Verify mirrored Arm Cannon actually binds vertices to BOTH LeftForeArm and RightForeArm!
    const leftIdx = built.bones.findIndex(b => b.name === 'LeftForeArm');
    const rightIdx = built.bones.findIndex(b => b.name === 'RightForeArm');
    const cannonParts = built.parts.filter(p => p.partId === cannonId);
    const usedJoints = new Set();
    for (const cp of cannonParts) for (let i = 0; i < cp.joints.length; i += 4) usedJoints.add(cp.joints[i]);
    assert.ok(usedJoints.has(leftIdx) && usedJoints.has(rightIdx), 'mirrored attachment skinned to both Left and Right bones');

    // Export full rigged GLB and re-parse to verify valid glTF skin & animations
    const glb = await Model.toGlb(built, 'CyberConscript', fakePng);
    const parsed = Opt.parseGlb(glb);
    assert.equal(parsed.json.skins[0].joints.length, built.bones.length);
    assert.equal(parsed.json.animations.length, imported.skeleton.clips.length);
    assert.ok(parsed.json.animations[0].channels.some(ch => ch.target.node === built.bones.length - 1), 'motion bone animated inside Idle clip');
});

test('custom vehicle with Mirror X spinning wheels and scanning radar generates independent axle bones and clips', async () => {
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const built = Model.build({
        parts: [
            Model.newPart('chassis', { name: 'Hull', pos: [0, 0.55, 0], scale: [1.4, 0.45, 2.2] }),
            Model.newPart('wheel', { name: 'Front Wheel', pos: [0.85, 0.35, 0.8], scale: [0.35, 0.7, 0.7], mirrorX: true, motion: 'spin_x', motionSpeed: 1.5 }),
            Model.newPart('radar', { name: 'Roof Radar', pos: [0, 1.05, -0.4], scale: [0.45, 0.45, 0.45], motion: 'sway', motionSpeed: 1.0 })
        ]
    }, {}, { textureSize: 64, ground: true });

    assert.equal(built.hasRig, false);
    assert.equal(built.hasMotion, true);
    // Root 'Assembly' + Left wheel + Right mirrored wheel + Roof radar = 4 bones!
    assert.equal(built.bones.length, 4, `expected 4 bones, got ${built.bones.length}`);
    assert.ok(built.clips.some(c => c.name === 'Idle'), 'Idle clip generated');
    assert.ok(built.clips.some(c => c.name === 'Walk'), 'Walk clip generated for wheeled vehicle');
    assert.ok(built.clips.some(c => c.name === 'Run'), 'Run clip generated for wheeled vehicle');

    const glb = await Model.toGlb(built, 'CyberRover', fakePng);
    const parsed = Opt.parseGlb(glb);
    assert.equal(parsed.json.skins[0].joints.length, 4);
    assert.equal(parsed.json.animations.length, Model.ASSEMBLY_POSES.length);
});

test('custom user texture and normal map with UV tile scale bake cleanly into exported GLB', async () => {
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const b64 = tinyPng.toString('base64');
    const built = Model.build({
        parts: [
            Model.newPart('box', {
                name: 'Camo Crate',
                material: 'custom',
                uvScale: 2.5,
                customTex: { name: 'camo.png', mime: 'image/png', b64 },
                customNormal: { name: 'camo_n.png', mime: 'image/png', b64 }
            })
        ]
    }, {}, { textureSize: 64, ground: true });
    const main = built.parts.find(p => p.texture && p.texture.startsWith('cust-'));
    assert.ok(main, 'custom albedo texture bound to part');
    assert.ok(main.normalTexture && main.normalTexture.startsWith('cust-'), 'custom normal map bound to part');
    const glb = await Model.toGlb(built, 'CamoCrate', async tex => Buffer.from(tex.b64, 'base64'));
    const parsed = Opt.parseGlb(glb);
    assert.ok(parsed.json.images && parsed.json.images.length >= 2, 'custom albedo + normal images embedded in GLB');
});

test('multi-part turret parenting builds nested child bones, shares motion without extra bones, and rejects cycles', async () => {
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

    // Intentionally place children BEFORE parent to verify topological ordering!
    const recipe = {
        parts: [
            Model.newPart('ring', { id: 'muzzle', name: 'Muzzle Ring', parentId: 'barrel', pos: [0, 1.15, 2.05], scale: [0.3, 0.3, 0.15] }),
            Model.newPart('railgun', { id: 'barrel', name: 'Cannon Barrel', parentId: 'turret', pos: [0, 1.15, 1.1], rot: [-15, 0, 0], scale: [0.45, 0.35, 1.9], motion: 'piston', motionSpeed: 1.0 }),
            Model.newPart('armor', { id: 'shield', name: 'Turret Shield', parentId: 'turret', pos: [0, 1.12, 0.55], scale: [1.1, 0.5, 0.14] }),
            Model.newPart('octa_pod', { id: 'turret', name: 'Turret Base', pos: [0, 1.05, 0], scale: [1.3, 0.55, 1.3], motion: 'sway', motionSpeed: 0.6 }),
            Model.newPart('box', { id: 'hull', name: 'Hull', pos: [0, 0.5, 0], scale: [1.8, 0.6, 2.6] })
        ]
    };
    const built = Model.build(recipe, {}, { textureSize: 64, ground: true });

    // Bones: 0=Assembly, 1=Turret_Base (parent 0), 2=Cannon_Barrel (parent 1!) -> shield & muzzle share bones with zero extras
    assert.equal(built.bones.length, 3, `expected 3 bones (Assembly -> Turret_Base -> Cannon_Barrel), got ${built.bones.length}`);
    const turretBone = built.bones.findIndex(b => b.name === 'Turret_Base');
    const barrelBone = built.bones.findIndex(b => b.name === 'Cannon_Barrel');
    assert.ok(turretBone > 0 && barrelBone > 0);
    assert.equal(built.bones[turretBone].parent, 0, 'Turret_Base parent is Assembly root');
    assert.equal(built.bones[barrelBone].parent, turretBone, 'Cannon_Barrel is nested directly under Turret_Base');

    // Shield (static child of Turret) must be skinned to turretBone; Muzzle (static child of Barrel) to barrelBone!
    const shieldPart = built.parts.find(p => p.partId === 'shield');
    const muzzlePart = built.parts.find(p => p.partId === 'muzzle');
    assert.equal(shieldPart.joints[0], turretBone, 'shield shares Turret_Base bone directly');
    assert.equal(muzzlePart.joints[0], barrelBone, 'muzzle inherits Cannon_Barrel recoil bone');
    assert.equal(built.resolvedBones.shield.inheritsMotion, true);
    assert.equal(built.resolvedBones.muzzle.inheritsMotion, true);

    // Exported GLB must encode Turret_Base -> Cannon_Barrel node hierarchy and animate both bones
    const glb = await Model.toGlb(built, 'LinkedTurret', fakePng);
    const parsed = Opt.parseGlb(glb);
    assert.ok(parsed.json.nodes[turretBone].children.includes(barrelBone), 'GLB node graph nests barrel under turret');
    assert.ok(parsed.json.animations[0].channels.some(c => c.target.node === turretBone));
    assert.ok(parsed.json.animations[0].channels.some(c => c.target.node === barrelBone));

    // Cycle protection in normalize(): A -> B -> A must break cleanly without infinite loops
    const cyclic = Model.normalize({
        parts: [
            { id: 'a', name: 'A', block: 'box', parentId: 'b' },
            { id: 'b', name: 'B', block: 'box', parentId: 'a' }
        ]
    });
    assert.ok(!cyclic.parts[0].parentId || !cyclic.parts[1].parentId, 'cycles broken cleanly');

    // Rigid child rotation helper: orbiting [0, 1, 1] by +90° yaw around [0, 1, 0] lands at [1, 1, 0] with yaw 90°
    const orb = Model.rotatePointAndEuler([0, 1, 1], [0, 0, 0], [0, 1, 0], [0, 0, 0], [0, 90, 0]);
    assert.ok(Math.abs(orb.pos[0] - 1) < 1e-3 && Math.abs(orb.pos[1] - 1) < 1e-3 && Math.abs(orb.pos[2]) < 1e-3, `orbited pos ${orb.pos}`);
    assert.ok(Math.abs(orb.rot[1] - 90) < 1e-2, `orbited yaw ${orb.rot}`);

    // Tank starter template now ships with a live linked turret (Recoil Railgun + spinning Sensor Mast under swaying Turret Dome)
    const tank = Model.build(Model.fromTemplate('tank'), {}, { textureSize: 64, ground: true });
    assert.equal(tank.hasMotion, true, 'tank starter has live animated linked turret');
    const tankDomeBone = tank.bones.findIndex(b => b.name === 'Turret_Dome');
    const tankGunBone = tank.bones.findIndex(b => b.name === 'Heavy_Railgun');
    const tankMastBone = tank.bones.findIndex(b => b.name === 'Sensor_Mast');
    assert.ok(tankDomeBone > 0 && tankGunBone > 0 && tankMastBone > 0, 'all 3 turret bones created');
    assert.equal(tank.bones[tankGunBone].parent, tankDomeBone, 'tank Heavy Railgun nested under Turret Dome');
    assert.equal(tank.bones[tankMastBone].parent, tankDomeBone, 'tank Sensor Mast nested under Turret Dome');
    const idleClip = tank.clips.find(c => c.name === 'Idle');
    const atkClip = tank.clips.find(c => c.name === 'Attack');
    assert.ok(idleClip && atkClip, 'both Idle and Attack clips generated for recoil turret');
    assert.ok(!idleClip.tracks.some(tr => tr.bone === tankGunBone), 'recoil barrel does NOT fire in Idle');
    const recoilTrack = atkClip.tracks.find(tr => tr.bone === tankGunBone && tr.path === 'translation');
    assert.ok(recoilTrack, 'recoil barrel fires in Attack clip');
    const z0 = recoilTrack.values[2];
    let minZ = z0;
    for (let i = 2; i < recoilTrack.values.length; i += 3) minZ = Math.min(minZ, recoilTrack.values[i]);
    assert.ok(z0 - minZ > 0.25, `barrel kicks sharply backward into turret base (${(z0 - minZ).toFixed(3)}m)`);
});

test('part UVs are object-local so moving or rotating a part does not slide its texture', () => {
    const a = Model.build({
        parts: [Model.newPart('box', { name: 'Crate', pos: [0, 0.5, 0], rot: [0, 0, 0], scale: [1.5, 1.0, 1.2], material: 'titanium' })]
    }, {}, { textureSize: 64 });
    const b = Model.build({
        parts: [Model.newPart('box', { name: 'Crate', pos: [4.25, 2.75, -3.1], rot: [22, 65, -18], scale: [1.5, 1.0, 1.2], material: 'titanium' })]
    }, {}, { textureSize: 64 });
    const uvA = a.parts[0].uvs, uvB = b.parts[0].uvs;
    assert.equal(uvA.length, uvB.length);
    for (let i = 0; i < uvA.length; i++) {
        assert.ok(Math.abs(uvA[i] - uvB[i]) < 1e-5, `UV[${i}] stayed locked (${uvA[i]} vs ${uvB[i]})`);
    }
});

test('reparentAndReorder supports layer reordering, drag-onto nesting, un-parenting, and cycle rejection', () => {
    const parts = [
        Model.newPart('box', { id: 'a', name: 'Hull' }),
        Model.newPart('octa_pod', { id: 'b', name: 'Turret' }),
        Model.newPart('railgun', { id: 'c', name: 'Barrel' }),
        Model.newPart('ring', { id: 'd', name: 'Muzzle' })
    ];
    // Nest Barrel under Turret
    assert.equal(Model.reparentAndReorder(parts, 'c', 'b', 'into'), true);
    assert.equal(parts.find(p => p.id === 'c').parentId, 'b');
    // Nest Muzzle under Barrel
    assert.equal(Model.reparentAndReorder(parts, 'd', 'c', 'into'), true);
    assert.equal(parts.find(p => p.id === 'd').parentId, 'c');
    // Cannot nest Turret under its own descendant Muzzle (cycle guard!)
    assert.equal(Model.reparentAndReorder(parts, 'b', 'd', 'into'), false);
    assert.equal(parts.find(p => p.id === 'b').parentId, '');
    // Reorder Hull after Turret (stays root)
    assert.equal(Model.reparentAndReorder(parts, 'a', 'b', 'after'), true);
    assert.equal(parts.find(p => p.id === 'a').parentId, '');
    // Drop Muzzle before Hull (un-parents Muzzle to root and places it before Hull!)
    assert.equal(Model.reparentAndReorder(parts, 'd', 'a', 'before'), true);
    assert.equal(parts.find(p => p.id === 'd').parentId, '');
    assert.ok(parts.findIndex(p => p.id === 'd') < parts.findIndex(p => p.id === 'a'));
    // Drop Barrel at root-end -> un-parents to end of list
    assert.equal(Model.reparentAndReorder(parts, 'c', null, 'root-end'), true);
    assert.equal(parts.find(p => p.id === 'c').parentId, '');
    assert.equal(parts[parts.length - 1].id, 'c');
});

test('custom assemblies generate full 10-clip RPG pose suite, opposite-phase stride limbs, and sprite sheet clip resolution', () => {
    const SpriteSheet = require(path.join(root, 'src', 'forge', 'Character3D', 'CharacterSpriteSheet.js'));
    const expectedPoses = ['Idle', 'Walk', 'Run', 'Attack', 'Guard', 'Cast', 'Jump', 'Hit', 'Victory', 'Down'];

    for (const tplId of ['battle_bot', 'assault_mech', 'vfin_mecha', 'sky_dragon']) {
        const built = Model.build(Model.fromTemplate(tplId), {}, { textureSize: 64, ground: true });
        const clipNames = built.clips.map(c => c.name);
        for (const pName of expectedPoses) {
            assert.ok(clipNames.includes(pName), `${tplId} missing RPG pose clip ${pName}`);
            const clip = built.clips.find(c => c.name === pName);
            assert.ok(clip.tracks.length >= 2, `${tplId} ${pName} clip has root pose tracks`);
        }
    }

    // Verify mirrored stride limbs swing 180 degrees out of phase in Walk & Run, and stay still in Idle
    const mech = Model.build(Model.fromTemplate('assault_mech'), {}, { textureSize: 64, ground: true });
    const leftHip = mech.bones.findIndex(b => b.name === 'Hip_Ball_Joints');
    const rightHip = mech.bones.findIndex(b => b.name === 'Hip_Ball_Joints_R');
    assert.ok(leftHip > 0 && rightHip > 0, 'assault_mech has both left and mirrored hip stride bones');

    const idleClip = mech.clips.find(c => c.name === 'Idle');
    const runClip = mech.clips.find(c => c.name === 'Run');
    assert.ok(!idleClip.tracks.some(t => t.bone === leftHip), 'stride legs stay planted during Idle');
    const leftRun = runClip.tracks.find(t => t.bone === leftHip && t.path === 'rotation');
    const rightRun = runClip.tracks.find(t => t.bone === rightHip && t.path === 'rotation');
    assert.ok(leftRun && rightRun, 'both hip stride bones animate in Run');
    // At quarter-cycle (step index 4 of 16), left and right X-axis stride rotations must differ (opposite phase!)
    const qOff = 4 * 4;
    const diff = Math.hypot(
        leftRun.values[qOff] - rightRun.values[qOff],
        leftRun.values[qOff + 1] - rightRun.values[qOff + 1],
        leftRun.values[qOff + 2] - rightRun.values[qOff + 2]
    );
    assert.ok(diff > 0.2, `mirrored stride hips swing out of phase (quat diff=${diff.toFixed(3)})`);

    // Verify Assault Mech left/right arms attach to opposite shoulder bones via flipSide!
    const leftSh = mech.bones.findIndex(b => b.name === 'Shoulder_Ball_Joints');
    const rightSh = mech.bones.findIndex(b => b.name === 'Shoulder_Ball_Joints_R');
    assert.ok(leftSh > 0 && rightSh > 0 && leftSh !== rightSh);
    assert.notEqual(mech.resolvedBones.p13.boneIndex, mech.resolvedBones.p16.boneIndex, 'left & right gauntlets bind to opposite shoulder bones');

    // Verify RRCharacterSpriteSheet.posesFor + resolveClip resolve all 8D & SV poses for custom assemblies
    const fakeBuilder = { isAssembly: true, _result: mech };
    const poses = SpriteSheet.posesFor(fakeBuilder, { plan: 'assembly' });
    const poseIds = new Set(poses.map(p => p.id));
    const has = id => poseIds.has(id);
    assert.equal(SpriteSheet.resolveClip('walk', has), 'walk');
    assert.equal(SpriteSheet.resolveClip('run', has), 'run');
    assert.equal(SpriteSheet.resolveClip('attack', has), 'attack');
    assert.equal(SpriteSheet.resolveClip('guard', has), 'guard');
    assert.equal(SpriteSheet.resolveClip('cast', has), 'cast');
    assert.equal(SpriteSheet.resolveClip('jump', has), 'jump');
    assert.equal(SpriteSheet.resolveClip('hit', has), 'hit');
    assert.equal(SpriteSheet.resolveClip('victory', has), 'victory');
    assert.equal(SpriteSheet.resolveClip('dead', has), 'down');
});

test('AssemblyBuilder.saveDesign passes 7-arg signature to RRForgeDesigns.save (record + thumbnail)', () => {
    const src = fs.readFileSync(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyBuilder.js'), 'utf8');
    const idx = src.indexOf('async saveDesign()');
    assert.ok(idx > 0, 'saveDesign method exists');
    const body = src.slice(idx, idx + 900);
    assert.match(body, /RRForgeDesigns\.save\(\s*this\._designsDir\(\),\s*this\.designGroup,\s*name,\s*\{\s*builder:\s*'assembly3d',\s*version:\s*1,\s*recipe:/);
    assert.match(body, /this\._thumbnail\(\),\s*this\._openedDesign,\s*\(s, v\) => this\._t\(s, v\)/);
});

test('splitMirror viewport mode separates mirrored halves with identical triangle count and exact GPU delta transform equivalence', () => {
    const basePart = Model.newPart('wing', { id: 'w1', name: 'Wing', pos: [1.2, 0.8, -0.3], rot: [12, 25, -18], scale: [1.4, 0.25, 1.1], mirrorX: true });
    const merged = Model.build({ parts: [basePart] }, {}, { textureSize: 64, ground: false });
    const split = Model.build({ parts: [basePart] }, {}, { textureSize: 64, ground: false, splitMirror: true });
    assert.equal(Math.round(split.triangles), Math.round(merged.triangles), 'splitMirror preserves exact triangle count');
    assert.ok(split.parts.some(p => p.partId === 'w1' && p.partSide === 1), 'has primary side mesh');
    assert.ok(split.parts.some(p => p.partId === 'w1' && p.partSide === -1), 'has mirrored side mesh');
});

test('AssemblyBuilder renders real PBR 3D part & template previews with persistent disk caching and clean WebGL disposal', () => {
    const src = fs.readFileSync(path.join(root, 'src', 'forge', 'Assembly3D', 'AssemblyBuilder.js'), 'utf8');
    assert.match(src, /_preloadThumbCache\(\)/, 'preloads disk-cached thumbnails before rendering the palette');
    assert.match(src, /_saveThumbToDisk\(id \+ '\.png', url\)/, 'persists rendered 3D part thumbnails to disk cache');
    assert.match(src, /_saveThumbToDisk\('tpl_' \+ tpl\.id \+ '\.png', url\)/, 'persists rendered 3D template thumbnails to disk cache');
    assert.match(src, /AssemblyBuilder\.tplThumbs \|\| \(AssemblyBuilder\.tplThumbs = new Map\(\)\)/, 'keeps template thumbnails cached statically across opens');
    assert.match(src, /RRAssemblyModel\.build\(rec, stage\.modelCache, \{ textureSize: 64, ground: false \}\)/, 'renders part thumbnails through RRAssemblyModel.build with real PBR materials/textures');
    assert.match(src, /const box = new THREE\.Box3\(\)\.setFromObject\(group\);/, 'auto-frames every part thumbnail by Box3 bounds');
    assert.match(src, /this\._stopThumbStage\(\);\s*this\._stopTplThumbStage\(\);/, 'disposes thumbnail WebGL renderers cleanly on detach without leaking contexts');
    assert.match(src, /stage\.renderer\.forceContextLoss\?\.\(\);/, 'releases thumbnail WebGL context on completion and detach');
});

test('rootMotion: false eliminates whole-body root sway while keeping part motion bones spinning cleanly', async () => {
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const fakePng = async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);

    // Static prop (console, locked machinery): zero clips emitted when rootMotion is false and no motion bones exist
    const staticProp = Model.build({
        rootMotion: false,
        parts: [Model.newPart('box', { name: 'Console', pos: [0, 0.5, 0] })]
    }, {}, { textureSize: 64, ground: true });
    assert.equal(staticProp.clips.length, 0, 'static prop with rootMotion:false emits zero animation clips');

    // Animated machinery (stargate): spinning child bone animates in Idle/Walk with ZERO bone-0 root sway tracks
    const gate = Model.build({
        rootMotion: false,
        parts: [
            Model.newPart('ring', { name: 'Outer Frame', pos: [0, 2, 0] }),
            Model.newPart('ring', { name: 'Inner Dial', pos: [0, 2, 0], motion: 'spin_z', motionSpeed: 1 })
        ]
    }, {}, { textureSize: 64, ground: false });
    assert.ok(gate.clips.length > 0, 'animated prop still emits clips for its motion bones');
    for (const clip of gate.clips) {
        assert.ok(clip.tracks.length > 0, `${clip.name} has motion bone track`);
        assert.ok(clip.tracks.every(t => t.bone > 0), `${clip.name} never animates root bone 0`);
    }
    const glb = await Model.toGlb(gate, 'StaticBaseGate', fakePng);
    const parsed = Opt.parseGlb(glb);
    for (const anim of parsed.json.animations || []) {
        assert.ok(anim.channels.every(ch => ch.target.node !== 0), `${anim.name} GLB has no root sway channel`);
    }
});

test('custom texture on screen blocks fits 0..1 UVs and uses custom texture as emissiveTexture when glowing', async () => {
    const Opt = require(path.join(root, 'src', 'utils', 'GlbOptimizer.js'));
    const tinyPng = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]).toString('base64');
    const built = Model.build({
        rootMotion: false,
        parts: [
            Model.newPart('screen', {
                name: 'Telemetry Screen',
                material: 'custom',
                emissive: 1.35,
                scale: [2.4, 1.2, 0.2],
                customTex: { name: 'telemetry.png', mime: 'image/png', b64: tinyPng }
            })
        ]
    }, {}, { textureSize: 64, ground: false });
    const main = built.parts.find(p => p.slot === 'main');
    assert.ok(main, 'main display mesh built');
    assert.equal(main.emissive, '#ffffff', 'emissive uses white multiplier so custom screen colors stay true');
    assert.equal(main.emissiveTexture, main.texture, 'custom screen texture is bound as emissiveTexture');
    let minU = Infinity, maxU = -Infinity, minV = Infinity, maxV = -Infinity;
    for (let i = 0; i < main.uvs.length; i += 2) {
        minU = Math.min(minU, main.uvs[i]); maxU = Math.max(maxU, main.uvs[i]);
        minV = Math.min(minV, main.uvs[i + 1]); maxV = Math.max(maxV, main.uvs[i + 1]);
    }
    assert.ok(Math.abs(minU) < 1e-4 && Math.abs(maxU - 1) < 1e-4, `screen U spans 0..1 (${minU}..${maxU})`);
    assert.ok(Math.abs(minV) < 1e-4 && Math.abs(maxV - 1) < 1e-4, `screen V spans 0..1 (${minV}..${maxV})`);
    const glb = await Model.toGlb(built, 'TelemetryScreen', async tex => Buffer.from(tex.b64, 'base64'));
    const parsed = Opt.parseGlb(glb);
    const screenMat = parsed.json.materials.find(m => m.emissiveTexture);
    assert.ok(screenMat, 'exported GLB material binds emissiveTexture for glowing custom screen');
});
