/**
 * Reflections: a model's surface and a water sheet's look, read, saved and
 * drawn: the world captured into a cube beside the camera, mirrored by
 * shiny materials only, and never read by a renderer that did not draw it.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const THREE = global.THREE;

test('a model\'s surface is read, clamped, and saved only while it reflects', () => {
    assert.equal(Reactor3D.readModelSurface({}), null, 'no surface: the file\'s own metal stands');
    assert.deepEqual({ ...Reactor3D.readModelSurface({ surface: { reflect: 3, gloss: -1, metal: 0.5, tint: '#FFCC55' } }) },
        { reflect: 1, gloss: 0, metal: 0.5, tint: '#FFCC55', texture: 0 });
    assert.equal(Reactor3D.readModelSurface({ surface: { reflect: 1, texture: 0.85 } }).texture, 0.85, 'how much paint stays under the shine');
    assert.ok('surface' in Reactor3D.readModelTransform({}), 'the transform carries it to every placement');
    const Database3DEditor = require(path.join(repoRoot, 'editor', 'src', 'database', 'Database3DEditor.js'));
    const chrome = { reflect: 1, gloss: 0.95, metal: 1, tint: '#ffffff' };
    const saved = JSON.parse(Database3DEditor.mergeSidecar('{"rig":{"template":"humanoid"}}', [], [], {}, [], undefined, undefined, chrome));
    assert.deepEqual(saved.surface, chrome);
    assert.deepEqual(saved.rig, { template: 'humanoid' }, 'the rest of the file is kept');
    const cleared = JSON.parse(Database3DEditor.mergeSidecar(JSON.stringify(saved), [], [], {}, [], undefined, undefined, { reflect: 0 }));
    assert.equal('surface' in cleared, false, 'a surface that reflects nothing is dropped');
    const kept = JSON.parse(Database3DEditor.mergeSidecar(JSON.stringify(saved), [], [], {}, []));
    assert.deepEqual(kept.surface, chrome, 'a save that does not touch the surface keeps it');
});

test('a shiny material carries the reflection; a plain one compiles as before; a cloned one keeps working', () => {
    const plain = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    const shiny = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    Reactor3D.setMaterialShine(shiny, { reflect: 1, gloss: 0.9, metal: 1, tint: '#ffcc55' });
    assert.ok(Reactor3D.shineOf(shiny) && !Reactor3D.shineOf(plain));
    assert.match(shiny.customProgramCacheKey(), /\|shine/);
    assert.doesNotMatch(plain.customProgramCacheKey(), /\|shine/);
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader };
    Reactor3D.injectShine(shiny, shader);
    assert.match(shader.fragmentShader, /float rrLod = rrEnvMaxLod > 0\.0 \? clamp\(rrEnvMaxLod \+ log2\(max\(3\.14159265 \* rrFinish\.y \* rrFinish\.y \/ \(1\.0 \+ rrFinish\.y\), 1e-6\)\), [0-9.]+, rrEnvMaxLod\) : 0\.0;\n\tvec3 rrEnv = textureLod\(rrEnvMap, rrR, rrLod\)\.rgb;/, 'rougher reads a blurrier level');
    assert.ok(shader.uniforms.rrShine.value.isVector4);
    const clone = shiny.clone();
    clone.userData = JSON.parse(JSON.stringify(shiny.userData));
    assert.ok(Reactor3D.shineOf(clone).vector.isVector4, 'userData copied through JSON is made whole again');
    assert.match(shader.fragmentShader, /rrN = dot\(rrN, rrV\) < 0\.0 \? -rrN : rrN/, 'an inward normal is turned to the eye, not read as grazing');
    assert.match(shader.fragmentShader, /rrShine\.w/, 'the texture it keeps is a uniform');
    // Off and on again: the material must compile afresh, or three reuses the cached
    // shiny program with the plain compile's uniforms and drops every draw.
    let disposed = 0;
    shiny.addEventListener('dispose', () => disposed++);
    Reactor3D.setMaterialShine(shiny, null);
    assert.equal(Reactor3D.shineOf(shiny), null);
    Reactor3D.setMaterialShine(shiny, { reflect: 1, gloss: 0.9, metal: 1, tint: '#ffffff', texture: 0.5 });
    assert.equal(disposed, 2, 'each toggle releases the cached programs');
    Reactor3D.setMaterialShine(shiny, { reflect: 0.5, gloss: 0.9, metal: 1, tint: '#ffffff', texture: 0.5 });
    assert.equal(disposed, 2, 'a change while shining only moves the uniforms');
    assert.equal(Reactor3D.shineOf(shiny).vector.w, 0.5);
});

test('a renderer that did not draw the capture reflects the studio gradient instead', () => {
    const R = Reactor3D.Reflections;
    R.reset();
    const map = {}, preview = {};
    R._target = { texture: 'cube' };
    R._ready = true; R._renderer = map;
    R.bind(map);
    assert.equal(R.uniforms().rrEnvMap.value, 'cube');
    assert.equal(R.uniforms().rrEnvFlip.value, 1);
    R._capturing = true;
    R.bind(map);
    assert.notEqual(R.uniforms().rrEnvMap.value, 'cube', 'while a face is drawn, what shines in it reads the studio, never the cube being written');
    R._capturing = false;
    R.bind(preview);
    assert.notEqual(R.uniforms().rrEnvMap.value, 'cube', 'a preview gets the fallback');
    assert.equal(R.uniforms().rrEnvFlip.value, -1);
    R._target = null; R.reset();
});

test('a water sheet\'s look survives both the runtime\'s and the editor\'s reading of it', () => {
    const sheet = { x0: 0, y0: 0, x1: 3, y1: 3, level: 1, material: 'Water', reflect: 1, gloss: 0.92, tint: '#D8DDE3' };
    const runtime = Reactor3D.normalizeWater(sheet, { width: 10, height: 10 });
    assert.deepEqual([runtime.reflect, runtime.gloss, runtime.tint], [1, 0.92, '#d8dde3']);
    const E = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MapElevation.js'));
    const map = { width: 10, height: 10, reactor3d: { version: 1, water: [{ x0: 0, y0: 0, x1: 3, y1: 3, level: 1, material: 'Water' }] } };
    assert.ok(E.styleWaterRegion(map, E.water(map)[0], { reflect: 1, gloss: 0.92, tint: '#d8dde3' }));
    assert.deepEqual([E.water(map)[0].reflect, E.water(map)[0].tint], [1, '#d8dde3']);
    assert.ok(E.styleWaterRegion(map, E.water(map)[0], { reflect: 0 }));
    assert.equal('reflect' in E.water(map)[0], false, 'Plain clears the look');
    const material = Reactor3D.waterMaterial(null, runtime);
    assert.equal(material.userData.rrWaterLook.x, 1);
    assert.ok(Math.abs(material.userData.rrWaterLook.y - 0.08) < 1e-6, 'roughness is one less gloss');
});

test('the capture is taken after the shadow maps, in the game and in the editor', () => {
    const core = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    assert.match(core, /scale = this\.upscaled\(\) \? this\._scale : 1;[\s\S]{0,3200}?Reactor3D\.prepareWorldFrame\(this\._renderer, mapScene, scene, this\._camera, undefined, scale\);/, 'the map\'s frame step');
    assert.match(core, /if \(shadows !== false && mapScene\.renderShadows\) mapScene\.renderShadows\([^\n]+\n\s*Reactor3D\.prepareReflections\(renderer, mapScene, scene, camera, scale\);/, 'the capture and the mirrors after the shadow maps');
    assert.match(core, /Reactor3D\.prepareReflections = function[\s\S]{0,2600}if \(capture \|\| mirrors\.length\) renderer\.resetState\(\);/, 'three forgets the texture units PIXI unbound before the capture and the mirrors draw');
    assert.match(core, /const probe = mapScene\.reflectionProbe \? mapScene\.reflectionProbe\(camera\) : null;\n\s*if \(probe\) F\.update\(renderer, scene, probe\.position, probe\.hidden, probe\.toward, probe\.radius, probe\.reach\);/);
    // A face left for a refresh with no update is taken the same way, after three forgets its state.
    assert.match(fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8'), /const probe = mapScene\.reflectionProbe\(owed\.camera\);\n\s*if \(!probe\) return;\n\s*renderer\.resetState\(\);\n\s*this\.update\(renderer, scene, probe\.position, probe\.hidden, probe\.toward, probe\.radius, probe\.reach\);/);
    const editor = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'MapEditor3D.js'), 'utf8');
    // From the camera (p is its position), every other face the one behind it.
    assert.match(editor, /const p = this\.camera\.position;/);
    assert.match(editor, /reflections\.update\(this\.renderer, scene, p, this\.mapScene\.reflectionHidden\?\.\(\), behind\)/);
});

test('nothing reflects until its model says so; the capture leaves out the shadow sentinel and the characters', () => {
    const models = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_models.js'), 'utf8');
    assert.doesNotMatch(models, /setMaterialShine\(mat, mat\.userData\.glbShine\)/, 'a file\'s metal is a starting point, not on by itself');
    const material = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    material.userData.glbShine = { reflect: 0.7, gloss: 0.6, metal: 1, tint: '#ffffff' };
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(), material);
    Reactor3D.applyModelSurface(mesh, null);
    assert.equal(Reactor3D.shineOf(material), null);
    // The capture: the sentinel and the listed objects are hidden for the face and shown again after.
    const R = Reactor3D.Reflections;
    const sentinel = { visible: true }, hero = { visible: true };
    const seen = [];
    const saved = Reactor3D.Shadows._sentinel;
    Reactor3D.Shadows._sentinel = sentinel;
    R.reset(); R.wanted = true;
    const weak = Reactor3D.isWeakGpu; Reactor3D.isWeakGpu = () => false;
    R._target = { texture: {} };
    R._camera = { position: { set() {} }, updateMatrixWorld() {}, children: [0, 1, 2, 3, 4, 5] };
    const faces = [];
    const renderer = { getRenderTarget: () => null, setRenderTarget(target, face) { if (target) faces.push(face); }, autoClear: false, render: () => seen.push([sentinel.visible, hero.visible, R._capturing]) };
    try {
        R.update(renderer, {}, { x: 0, y: 0, z: 0 }, [hero]);
        assert.deepEqual(seen, [[false, false, true]], 'both left out of the face, drawn as a capture');
        assert.deepEqual([sentinel.visible, hero.visible, R._capturing], [true, true, false], 'and back afterwards');
        // Round the cube once, then the face toward the camera (at -z) every other frame.
        for (let i = 0; i < 9; i++) R.update(renderer, {}, { x: 0, y: 0, z: 0 }, [], { x: 0.2, y: 0.5, z: -4 });
    } finally {
        Reactor3D.Shadows._sentinel = saved; Reactor3D.isWeakGpu = weak; R._target = null; R._camera = null; R.reset();
    }
    assert.deepEqual(faces, [0, 1, 2, 3, 4, 5, 0, 5, 1, 5], 'the mirror face (-z, toward the camera) comes round every other frame once the cube is whole');
});

test('a deferred cube face binds a safe sampler before water without reflections draws, including on render failure', () => {
    const F = Reactor3D.Reflections, saved = { ...F }, studio = Reactor3D.studioEnvMap, weak = Reactor3D.isWeakGpu;
    const fallback = new THREE.CubeTexture(), capture = { texture: new THREE.CubeTexture() }, previous = {};
    const scene = new THREE.Scene(), camera = {}, hidden = { visible: true };
    let target = previous, draws = 0, fail = false;
    const renderer = {
        autoClear: false, resetState() {}, getRenderTarget: () => target,
        setRenderTarget(next) { target = next; },
        render() {
            draws++;
            assert.ok(shader.uniforms.rrEnvMap.value !== target.texture, 'an active sampler cannot read the cube face being written, even when water reflect is zero');
            assert.ok(shader.uniforms.rrEnvMap.value === fallback);
            if (fail) throw Error('intentional capture failure');
        }
    };
    Reactor3D.studioEnvMap = () => fallback;
    Reactor3D.isWeakGpu = () => false;
    Object.assign(F, { _uniforms: null, wanted: true, _ready: true, _renderer: renderer, _target: capture, _face: 0, _tick: 6,
        _camera: { position: { set() {} }, updateMatrixWorld() {}, children: Array(6).fill(camera) } });
    const water = Reactor3D.waterMaterial(null, { reflect: 0 });
    const shader = { uniforms: {}, vertexShader: 'void main() {}', fragmentShader: 'void main() {}' };
    water.onBeforeCompile(shader);
    const mapScene = { reflectionProbe: () => ({ position: { x: 0, y: 1, z: 0 }, hidden: [hidden] }) };
    try {
        assert.equal(!!water.__reactorReflects, false, 'this material has no reflection binding hook');
        for (fail of [false, true]) {
            F.bind(renderer);
            assert.ok(shader.uniforms.rrEnvMap.value === capture.texture, 'the preceding main draw used the live cube');
            F._owed = { renderer, mapScene, scene, camera };
            if (fail) assert.throws(() => F.takeOwed(renderer, mapScene, scene), /intentional capture failure/);
            else F.takeOwed(renderer, mapScene, scene);
            assert.ok(target === previous);
            assert.equal(renderer.autoClear, false);
            assert.equal(hidden.visible, true);
            assert.equal(F._capturing, false);
            F.bind(renderer);
            assert.ok(shader.uniforms.rrEnvMap.value === capture.texture, 'the next main draw can use the cube again');
        }
        assert.equal(draws, 2);
    } finally {
        Object.assign(F, saved);
        Reactor3D.studioEnvMap = studio; Reactor3D.isWeakGpu = weak;
        water.dispose(); fallback.dispose(); capture.texture.dispose();
    }
});

test('near a mirror-bright model the capture stands inside it, with it hidden and the party in view', () => {
    const shiny = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    Reactor3D.setMaterialShine(shiny, { reflect: 1, gloss: 0.95, metal: 1, tint: '#ffffff', texture: 0 });
    const tank = new THREE.Group(); tank.add(new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), shiny)); tank.position.set(10, 1, 10);
    const hero = new THREE.Group(); hero.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1), Reactor3D.litMaterial(new THREE.MeshBasicMaterial()))); hero.position.set(10, 1, 13);
    const scene = new THREE.Scene(); scene.add(tank, hero); scene.updateMatrixWorld(true);
    const fake = { _modelInstances: new Map([[1, { object: tank }], [2, { object: hero }]]), reflectionHidden: Reactor3D.MapScene.prototype.reflectionHidden, reflectionHolders: Reactor3D.MapScene.prototype.reflectionHolders, reflectionSubject: Reactor3D.MapScene.prototype.reflectionSubject };
    const near = Reactor3D.MapScene.prototype.reflectionProbe.call(fake, { position: new THREE.Vector3(10, 4, 18) });
    assert.deepEqual([near.position.x, near.position.z], [10, 10], 'from the model\'s middle');
    assert.deepEqual(near.hidden, [tank], 'only the model itself is left out: the hero is in the mirror');
    assert.ok(near.toward, 'and the face toward the camera is kept fresh');
    // What stands inside the capture's reach is left out too: filmed from within, or a hand's width
    // off, it filled the cube with its own dark insides (the party on one tile at a map's arrival,
    // a motorcycle beside the player), and every shiny surface near it reflected black.
    const stacked = new THREE.Group(); stacked.add(new THREE.Mesh(new THREE.BoxGeometry(1, 2, 1))); stacked.position.set(10, 1, 10);
    const bike = new THREE.Group(); bike.add(new THREE.Mesh(new THREE.BoxGeometry(2, 1, 1))); bike.position.set(11, 0, 10);
    scene.add(stacked, bike); scene.updateMatrixWorld(true);
    fake._modelInstances.set(3, { object: stacked }); fake._modelInstances.set(4, { object: bike });
    fake._probeChoice = null;
    const crowded = Reactor3D.MapScene.prototype.reflectionProbe.call(fake, { position: new THREE.Vector3(10, 4, 18) });
    assert.deepEqual(crowded.hidden, [tank, stacked, bike], 'the model, and what stands inside its reach; the hero three tiles off is still in the mirror');
    // Another shiny model a few tiles off is left out as well: it would reflect a close-up of itself.
    const chrome = new THREE.Group(); chrome.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shiny)); chrome.position.set(14, 0, 10);
    const distant = new THREE.Group(); distant.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), shiny)); distant.position.set(10 + Reactor3D.MIRROR_HIDE_REACH + 3, 0, 10);
    scene.add(chrome, distant); scene.updateMatrixWorld(true);
    fake._modelInstances.set(5, { object: chrome }); fake._modelInstances.set(6, { object: distant });
    fake._probeChoice = null;
    const shinyNear = Reactor3D.MapScene.prototype.reflectionProbe.call(fake, { position: new THREE.Vector3(10, 4, 18) });
    assert.ok(shinyNear.hidden.includes(chrome) && !shinyNear.hidden.includes(distant) && !shinyNear.hidden.includes(hero), 'a shiny neighbor is left out; one past MIRROR_HIDE_REACH and the plain hero stay');
    for (const k of [3, 4, 5, 6]) fake._modelInstances.delete(k);
    fake._probeChoice = null;
    const far = Reactor3D.MapScene.prototype.reflectionProbe.call(fake, { position: new THREE.Vector3(80, 4, 80) });
    assert.equal(far.position.x, 80, 'out of reach, from the camera');
    assert.equal(far.hidden.length, 2, 'with the characters left out, as before');
});

test('a mirror finish finds its flat panels, reflects the camera in the one facing it, and clips at the glass', () => {
    // Two facing mirror slabs, the player between: the house of mirrors picks both.
    const shiny = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    Reactor3D.setMaterialShine(shiny, Reactor3D.PIECE_FINISHES.mirror);
    const slab = z => { const m = new THREE.Mesh(new THREE.BoxGeometry(10, 4, 1), shiny); m.position.set(0, 2, z); return m; };
    const room = new THREE.Group(); room.add(slab(0.5), slab(8.5)); room.updateMatrixWorld(true);
    assert.ok(Reactor3D.isMirrorFinish(room));
    const panels = Reactor3D.mirrorPanels(room);
    assert.ok(panels.some(p => p.normal.z > 0.99 && Math.abs(p.d - 1) < 0.01), 'the near slab\'s face toward the room');
    assert.ok(panels.some(p => p.normal.z < -0.99 && Math.abs(p.d + 8) < 0.01), 'the far slab\'s face toward the room');
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200); camera.position.set(0, 1.6, 6.5); camera.lookAt(0, 1.6, 0); camera.updateMatrixWorld(true);
    const out = new THREE.PerspectiveCamera(), matrix = new THREE.Matrix4();
    assert.ok(Reactor3D.Mirrors.reflect(camera, new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, 1), out, matrix));
    assert.ok(Math.abs(out.position.z - (2 - 6.5)) < 1e-6, 'the reflected eye stands as far behind the glass as the eye before it');
    assert.equal(Reactor3D.Mirrors.reflect(camera, new THREE.Vector3(0, 0, -1), new THREE.Vector3(0, 0, 1), out, matrix), false, 'no picture from behind a mirror');
    {
        // Reflections inside reflections, the Mirror Room's: the eye against the north glass (z 1) looking askew, the
        // south glass at z 17. Each picture's near plane lies on its own glass, and its depth row is made from the
        // plain projection, never from the parent's oblique one: from that, the second reflection's room took 0.025 of
        // the depth range and a wall's face and its back drew in each other's place (owner, 2026-11-25).
        const eye = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400); eye.position.set(16.33, 2.69, 1.2); eye.lookAt(16.33 - 0.5, 2.69, 1.2 - 0.87); eye.updateMatrixWorld(true);
        const near = { n: new THREE.Vector3(0, 0, 1), p: new THREE.Vector3(0, 0, 1) }, far = { n: new THREE.Vector3(0, 0, -1), p: new THREE.Vector3(0, 0, 17) };
        const one = new THREE.PerspectiveCamera(), two = new THREE.PerspectiveCamera(), three = new THREE.PerspectiveCamera(), m = new THREE.Matrix4();
        assert.ok(Reactor3D.Mirrors.reflect(eye, near.n, near.p, one, m));
        assert.ok(Reactor3D.Mirrors.reflect(one, far.n, far.p, two, m));
        assert.ok(Reactor3D.Mirrors.reflect(two, near.n, near.p, three, m));
        const depth = (cam, x, y, z) => { const v = new THREE.Vector4(x, y, z, 1).applyMatrix4(cam.matrixWorldInverse).applyMatrix4(cam.projectionMatrix); return v.z / v.w; };
        for (const [cam, glass, name] of [[one, 1, 'first'], [two, 17, 'second'], [three, 1, 'third']]) {
            for (const x of [6, 10, 14]) for (const y of [0.2, 1.6, 3]) {
                assert.ok(Math.abs(depth(cam, x, y, glass) + 1) < 5e-3, `${name} reflection: the glass at x ${x} lies on the near plane (${depth(cam, x, y, glass)})`);
            }
            // Behind the glass from its eye (the wall's slab) is cut; the room before it is drawn, nearer first, over a
            // real share of the depth range (the room's far side 16 tiles off).
            const into = glass === 1 ? 1 : -1, a = depth(cam, 8, 1.5, glass + into), b = depth(cam, 8, 1.5, glass + 15.5 * into);
            assert.ok(a > -1 && a < 1 && b > a && b < 1, `${name} reflection: the room is drawn in depth order (${a}, ${b})`);
            assert.ok(b - a > 0.3, `${name} reflection: the room spans a real share of the depth range (${a} to ${b})`);
            assert.ok(depth(cam, 8, 1.5, glass - 0.5 * into) < -1, `${name} reflection: the wall behind its glass is cut`);
        }
        assert.ok(two.userData.rrPlainProjection.equals(eye.projectionMatrix), 'each reflected eye keeps the plain projection for the next');
        // The main view: a mirror in view with no picture of its own in the tree (a door's jamb) takes its whole
        // picture in a spare slot, not the capture; a mirror out of view takes none (owner, 2026-11-25).
        const M = Reactor3D.Mirrors, kept = { last: M._last, live: M._live, active: M.active, eye: M._eye, applied: M._applied };
        const box = (x0, y0, z0, x1, y1, z1) => new THREE.Box3(new THREE.Vector3(x0, y0, z0), new THREE.Vector3(x1, y1, z1));
        const texture = new THREE.Texture(), behind = new THREE.Texture();
        try {
            M._live = []; M.active = true; M._eye = eye; M._applied = null;
            // Looking west: the west wall (x 1) before the eye, the east wall (x 31) behind it.
            eye.lookAt(16.33 - 0.87, 2.69, 1.2 - 0.5); eye.updateMatrixWorld(true); eye.matrixWorldInverse.copy(eye.matrixWorld).invert();
            M._last = [
                { normal: new THREE.Vector3(-1, 0, 0), d: -31, texture: behind, matrix: new THREE.Matrix4(), uv: null, box: box(30.8, 0, 0, 31.2, 18, 17) },
                { normal: new THREE.Vector3(1, 0, 0), d: 1, texture, matrix: new THREE.Matrix4(), uv: null, box: box(0.8, 0, 0, 1.2, 18, 17) }
            ];
            M.apply(true);
            const u = M.uniforms();
            assert.equal(u.rrMirrorOn0.value, 2, 'the wall in view takes its whole picture');
            assert.equal(u.rrMirrorMap0.value, texture);
            assert.equal(u.rrMirrorOn1.value, 0, 'the wall out of view takes no slot');
        } finally { Object.assign(M, { _last: kept.last, _live: kept.live, active: kept.active, _eye: kept.eye, _applied: kept.applied }); M.clear(); }
        // A door's jamb, in the west wall's own thickness, never shows in that wall's picture (`beyond`), and is thin
        // glass (`thinGlass`); the room's far wall is beyond it. In the plan, a mirror seen straight from the eye comes
        // before any reflection inside one (MIRROR_DIRECT_FIRST).
        const west = { normal: new THREE.Vector3(1, 0, 0), d: 1 }, jamb = box(-0.23, -0.23, 6.77, 1.23, 18.23, 7.23), east = box(30.77, -0.23, 0.77, 31.23, 18.23, 17.19);
        assert.equal(M.beyond(jamb, west), false, 'the jamb lies in the wall: never in its picture');
        assert.equal(M.beyond(east, west), true, 'the far wall is');
        assert.equal(M.thinGlass(jamb, new THREE.Vector3(0, 0, 1)), true, 'a jamb a tile across is thin');
        assert.equal(M.thinGlass(east, new THREE.Vector3(-1, 0, 0)), false, 'a wall is not');
        const view = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 400); view.position.set(4.15, 2.7, 9.45); view.lookAt(-5, 3.4, 8.1); view.updateMatrixWorld(true);
        const plane = (n, d, b) => ({ normal: n, d, point: n.clone().multiplyScalar(d), box: b, coverBox: b });
        const planes = [plane(new THREE.Vector3(1, 0, 0), 1, box(0.77, -0.23, 0.77, 1.23, 18.23, 17.19)), plane(new THREE.Vector3(-1, 0, 0), -31, east),
            plane(new THREE.Vector3(0, 0, 1), 7, jamb), plane(new THREE.Vector3(0, 0, -1), -10, box(-0.23, -0.23, 9.77, 1.23, 18.23, 10.23))];
        const top = M.plan(view, planes, 16, 5);
        const names = top.map(n => planes.indexOf(n.plane));
        assert.deepEqual(names.slice().sort(), [0, 2, 3], 'the wall ahead and both jambs, seen straight, each have a picture');
        const westNode = top.find(n => n.plane === planes[0]);
        assert.ok(westNode.children.every(c => c.plane !== planes[2] && c.plane !== planes[3]), 'no jamb inside the wall\'s own picture');
        assert.ok(westNode.children.some(c => c.plane === planes[1]), 'the far wall is');
    }
    // A frame: the renderer draws each mirror once (depth 2 with the other inside), and the main draw then reads them.
    const draws = [];
    const renderer = { getRenderTarget: () => null, setRenderTarget() {}, render: (s, cam) => draws.push(cam.position.z), getDrawingBufferSize: v => v.set(640, 360) };
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu; Reactor3D.isWeakGpu = () => false;
    try {
        M.update(renderer, new THREE.Scene(), camera, [room], null, [new THREE.Vector3(0, 0.1, 4), new THREE.Vector3(0, 1, 4), new THREE.Vector3(0, 1.8, 4)]);
        assert.equal(M.active, true);
        assert.equal(M._chosen.length, 2, 'the mirror before the eye and the one it reflects');
        // The view reads only the mirror before it; the one behind the eye is drawn inside that one's picture.
        assert.equal(M._live.length, 1);
        // (and, since 2026-11-17, one small whole picture a mirror for the next frame's deeper reflections: Mirrors.renderCovers)
        assert.ok(draws.length >= 2 && draws.length <= 2 * (Reactor3D.MIRROR_DEPTH + 1) + 2, 'bounded by the depth');
        assert.equal(M.uniforms().rrMirrorOn0.value, 1);
    } finally { Reactor3D.isWeakGpu = weak; M.clear(); M.active = false; M._live = null; M._applied = null; }
});

test('a built piece keeps its finish and wears it in its own shiny draw; water can be a mirror', () => {
    assert.equal(Reactor3D.normalizePiece({ kind: 'block', x: 1, y: 1, z: 0, material: '', finish: 'mirror' }).finish, 'mirror');
    assert.equal('finish' in Reactor3D.normalizePiece({ kind: 'block', x: 1, y: 1, finish: 'velvet' }), false, 'only known finishes');
    const E = require(path.join(repoRoot, 'editor', 'src', 'utils', 'MapElevation.js'));
    assert.equal(E.normalizePiece({ kind: 'block', x: 1, y: 1, finish: 'gold' }, null).finish, 'gold', 'the editor keeps it too');
    const world = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_world.js'), 'utf8');
    assert.match(world, /const look = shine \? piece\.material \+ "\\u0001" \+ shine : piece\.material;/, 'a surface is its own chunk draw');
    const own = Reactor3D.normalizePiece({ kind: 'block', x: 1, y: 1, finish: 'mirror', surface: { reflect: 0.7, gloss: 0.5, metal: 0.2, tint: '#FFCC55', texture: 0.4 } });
    assert.deepEqual({ ...own.surface }, { reflect: 0.7, gloss: 0.5, metal: 0.2, tint: '#FFCC55', texture: 0.4 }, 'the sliders\' surface is kept');
    assert.equal(Reactor3D.pieceSurface(own), own.surface, 'and wins over the finish');
    assert.equal(Reactor3D.pieceSurface({ finish: 'gold' }).tint, '#ffcc55');
    assert.match(world, /Reactor3D\.mirrorLookup\("rrEnvC", slot => "rrMirrorPlane" \+ slot \+ "\.y > 0\.9 && abs\(vRRWorldPos\.y - rrMirrorPlane" \+ slot \+ "\.w\) < 0\.4"/, 'water reads the mirror picture on its level');
    const lookup = Reactor3D.mirrorLookup('x', slot => 'on' + slot, '', '1.0');
    for (let slot = 0; slot < Reactor3D.MIRROR_SLOTS; slot++) assert.match(lookup, new RegExp('rrMirrorMap' + slot), 'every slot is read');
});

test('a capture sees no underwater wash, the ground at the feet is never cut, and the sky follows the capture', () => {
    const volume = Reactor3D.waterVolumeUniforms();
    volume.rrWaterCount.value = 2;
    let during = null;
    Reactor3D.withSkyAt(null, null, () => { during = volume.rrWaterCount.value; });
    assert.equal(during, 0, 'a mirror eye under its lake drew murky water');
    assert.equal(volume.rrWaterCount.value, 2, 'and the wash comes back after');
    volume.rrWaterCount.value = 0;
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    assert.match(lighting, /if \(abs\(rrFaceN\.y\) >= 0\.55 && vRRWorldPos\.y <= rrF\.y \+ 0\.5\) continue;/, 'ground about the character is never in the way');
});

test('the battle room reflects and casts through the map\'s own frame step, its props and lead actor included', () => {
    const main = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    const battle = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(main, /scale = this\.upscaled\(\) \? this\._scale : 1;[\s\S]{0,3200}?Reactor3D\.prepareWorldFrame\(this\._renderer, mapScene, scene, this\._camera, undefined, scale\);/, 'the map viewport');
    assert.match(battle, /R\.prepareWorldFrame\(this\.renderer,this\.world,this\.scene,this\.camera,shadowed\?\{mapData:this\.map,lights:this\.uniforms,focus\}:false\);\s*(this\.renderer\.setRenderTarget\(this\.target\);\s*)?R\.cacheUniformArrays\?\.\(this\.renderer\);\s*this\.renderer\.render\(this\.scene,this\.camera\);/, 'the battle room, right before its draw');
    assert.match(battle, /this\.world\.guestModels = \(\) => this\.models\.values\(\);/);
    const scene = Object.create(Reactor3D.MapScene.prototype);
    const tank = { object: { position: { distanceTo: () => 3 } } }, lead = { object: { position: {} } };
    scene._modelInstances = new Map();
    scene.guestModels = () => [tank, lead].values();
    scene.guestSubject = () => lead;
    assert.deepEqual(scene.reflectionHolders(), [tank, lead]);
    assert.equal(scene.reflectionSubject(), lead);
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    assert.match(lighting, /if \(this\._renderer && this\._renderer !== renderer\) \{ this\._ready = false;/, 'a new renderer starts its capture over');
});

test('battle shadows: the room\'s lights become shadow candidates with their own ids, published into its light set', () => {
    const own = Reactor3D.lightUniforms();
    const set = { rrLightCount: { value: 0 }, rrAmbient: { value: new Float32Array(3) }, rrLightPos: { value: new Float32Array(Reactor3D.SHADER_LIGHTS * 4) },
        rrLightColor: { value: new Float32Array(Reactor3D.SHADER_LIGHTS * 4) }, rrLightAim: { value: new Float32Array(Reactor3D.SHADER_LIGHTS * 4) },
        rrLightShadow: { value: new Float32Array(Reactor3D.SHADER_LIGHTS).fill(-1) } };
    const cast = { candidates: [], focus: { x: 5.5, z: 6 } };
    Reactor3D.packLightUniforms([{ id: 'room:0', x: 5, y: 5, radius: 4, height: 2 }, { id: 'room:1', x: 9, y: 5, radius: 3, shadow: false }, { x: 1, y: 1, radius: 2 }], {}, set, cast);
    assert.deepEqual(cast.candidates.map(c => c.id), ['room:0', '#2'], 'a light that casts nothing is left out');
    assert.equal(cast.candidates[0].index, 0);
    assert.ok(cast.candidates[0].gap < 0, 'the lead stands inside its reach');
    const S = Reactor3D.Shadows;
    S._lightSet = set;
    S._tiles = [{ id: 'room:0', candidate: { index: 0 }, origin: { x: 0, y: 0, z: 0 }, far: 4, valid: true }];
    S._dynTiles = [];
    S._publish(own);
    assert.equal(set.rrLightShadow.value[0], 0, 'the room\'s own light reads its row');
    S._lightSet = null; S._tiles = null; S._dynTiles = null;
    const battle = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(battle, /id:'room:'\+index/, 'room lights: names repeat, so rows would swap between them');
    assert.match(battle, /R\.Shadows\.markCaster\(object, !key\.startsWith\('prop:'\) \|\| R\.modelCasterMoves\?\./, 'animated props and battlers cast moving shadows');
    assert.match(battle, /key\.call\(this\) \+ '\|battle-room' \+ \(view\._shadowed \? '\|room-shadows' : ''\)/, 'programs follow whether the room holds the rows');
    assert.match(battle, /if\(m\.__battleRoomLight\)\{m\.needsUpdate=true;root\.Reactor3D\?\.touchMaterial\?\.\(m\);\}/, 'and are marked updated so the room-shadows program variant compiles when that changes');
});

test('a second owner takes the shadow rows only once the map has left them', () => {
    const S = Reactor3D.Shadows, map = {}, room = {};
    const saved = { renderer: S._renderer, at: S.lastRenderAt };
    S._renderer = null;
    assert.equal(Reactor3D.claimShadows(room), true, 'nobody holds them');
    S._renderer = map; S.lastRenderAt = performance.now();
    assert.equal(Reactor3D.claimShadows(room), false, 'the map drew them just now');
    assert.equal(Reactor3D.claimShadows(map), true);
    S.lastRenderAt = performance.now() - Reactor3D.SHADOW_CLAIM_IDLE_MS - 1;
    assert.equal(Reactor3D.claimShadows(room), true, 'the map has stopped drawing');
    S._renderer = saved.renderer; S.lastRenderAt = saved.at;
});

test('a mirror in view stays a sharp mirror far past the near reach; one off screen does not', () => {
    const scene = Object.create(Reactor3D.MapScene.prototype);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000);
    camera.position.set(0, 2, 0); camera.lookAt(0, 2, -10); camera.updateMatrixWorld(); camera.updateProjectionMatrix();
    const chunk = (x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(4, 4, 0.2)); m.position.set(x, 2, z); m.userData.pieceChunk = 0; m.updateMatrixWorld(); return m; };
    const ahead = chunk(0, -120), behind = chunk(0, 120), near = chunk(0, 30);
    const parent = new THREE.Group(); parent.add(ahead, behind, near);
    scene._modelInstances = new Map(); scene._waterMeshes = []; scene._pieceMeshes = [];
    scene._mirrorList = { frame: 0, list: [ahead, behind, near] };
    const picked = scene.mirrorCandidates(camera);
    assert.ok(picked.includes(ahead), '120 tiles off, in view: a planar mirror');
    assert.ok(!picked.includes(behind), '120 tiles off, behind: left to the capture');
    assert.ok(picked.includes(near), 'within the near reach either way');
});

test('a lake seen from a rooftop: the sky is never clipped out of a mirror, nothing is cut away in it, and far waves lie flat', () => {
    const cut = Reactor3D.cutawayUniforms();
    cut.rrCutTop.value = 12; cut.rrCutRadius.value = 3;
    let during = null;
    Reactor3D.withSkyAt(null, null, () => { during = [cut.rrCutTop.value, cut.rrCutRadius.value]; });
    assert.deepEqual(during, [1e9, 0], 'a reflection draws the buildings whole');
    assert.deepEqual([cut.rrCutTop.value, cut.rrCutRadius.value], [12, 3], 'and the cut comes back after');
    cut.rrCutTop.value = 1e9; cut.rrCutRadius.value = 0;
    const core = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    assert.match(core, /gl_Position\.z = gl_Position\.w \* 0\.99999;/, 'the sky dome is drawn at infinity: an oblique mirror frustum cut it to a disc');
    const world = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_world.js'), 'utf8');
    // Water's shading is RIVER_SHADE_GLSL, ponds and rivers alike.
    assert.match(world, /float rrFar = smoothstep\(25\.0, 80\.0, distance\(cameraPosition, vRRWorldPos\)\);/);
    assert.match(world, /vec3 rrWaveN = normalize\(mix\(vRRWaveNormal \+ .*, vec3\(0\.0, 1\.0, 0\.0\), rrFar\)\);/, 'far waves lie flat');
    assert.match(world, /float rrGlint = pow\(rrNdotH, 500\.0\) \* 1\.4 \+ pow\(rrNdotH, 60\.0\) \* 0\.12;/, 'the glint is the sun\'s, not a wash over a lake seen from above');
    // A low sun: straight down, the broad glint term is all but nothing.
    const L = [0.12, 0.55, -0.83], n = Math.hypot(...L), h = [L[0] / n, L[1] / n + 1, L[2] / n], hn = Math.hypot(...h);
    assert.ok(Math.pow(h[1] / hn, 60) * 0.12 < 0.001, 'no glint wash on a lake seen from above');
});

test('a mirror earns a picture by how much of the screen it covers, not a distance guess', () => {
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    assert.match(lighting, /const cover = box => \{[\s\S]{0,900}return w > 0 && h > 0 \? \(w \* h\) \/ 4 : 0;/, 'the projected box, clipped to the view');
    assert.match(lighting, /const share = 1000 \* cover\(worldBox\) \* facing;\s*(?:\/\/[^\n]*\n\s*)?scored\.push\(\{ normal: normal\.clone\(\), point: point\.clone\(\), d: normal\.dot\(point\), score: shows \* 1e6 \+ \(inView \? 1e3 : 0\) \+ share, share: inView \? share : 0,/);
    assert.match(lighting, /if \(p\.primary && !known\(p\) && p\.share >= 5\) planes\.push\(p\);/, 'past the first two, half a percent of the screen');
    assert.doesNotMatch(lighting, /far \* far \/ 400/, 'the distance falloff that left a plain wall 150 tiles off to the capture is gone');
});

test('a mirror kept from last frame still needs its share of the screen for an extra slot', () => {
    // Two facing mirrors (the house of mirrors) and a speck far off in view that held a slot last frame.
    const chunk = (w, h, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.2)); m.position.set(x, y, z); m.userData.pieceChunk = 0; m.updateMatrixWorld(true); return m; };
    const front = chunk(10, 6, 0, 2, -5), back = chunk(10, 6, 0, 2, 20), speck = chunk(0.2, 0.2, -3, 5, -40);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 500); camera.position.set(0, 2, 10); camera.lookAt(0, 2, 0); camera.updateMatrixWorld(true);
    const renderer = { getRenderTarget: () => null, setRenderTarget() {}, render() {}, getDrawingBufferSize: v => v.set(640, 360) };
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    const plane = (object, z, d) => ({ plane: { object, normal: new THREE.Vector3(0, 0, z), d } });
    try {
        M._chosen = [plane(front, 1, -4.9), plane(back, -1, -19.9), plane(speck, 1, -39.9)].map(entry => entry.plane);
        M.update(renderer, new THREE.Scene(), camera, [front, back, speck], null, null);
        assert.deepEqual(M._chosen.map(plane => plane.object), [front, back], 'the speck covers nothing: its 1.5x for being kept last frame is no share of the screen');
        M.update(renderer, new THREE.Scene(), camera, [], null, null);
        assert.equal(M._live, null, 'with nothing to mirror, no earlier plane (or map) is held on to');
        assert.equal(M._chosen, null);
        assert.equal(M.active, false);
    } finally { Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('a mirror wall stays a mirror with the eye right up against it, far from the wall\'s middle (runtime 20261123.1)', () => {
    // The Mirror Room's north wall: a chunk 16 tiles long and tall, the eye half a tile off it near one end.
    // Judged from the wall's middle it was edge-on, so no mirror was drawn and the capture's sky filled the view.
    const wall = new THREE.Mesh(new THREE.BoxGeometry(16, 9, 0.2), Reactor3D.litMaterial(new THREE.MeshBasicMaterial()));
    Reactor3D.setMaterialShine(wall.material, Reactor3D.PIECE_FINISHES.mirror);
    wall.position.set(8, 4.5, 0.9); wall.userData.pieceChunk = 0; wall.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(70, 16 / 9, 0.1, 200); camera.position.set(2, 1.6, 1.5); camera.lookAt(2, 1.6, 0); camera.updateMatrixWorld(true);
    const renderer = { getRenderTarget: () => null, setRenderTarget() {}, render() {}, getDrawingBufferSize: v => v.set(640, 360) };
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu; Reactor3D.isWeakGpu = () => false;
    try {
        M.update(renderer, new THREE.Scene(), camera, [wall], null, null);
        assert.equal(M.active, true);
        assert.ok(M._live[0].plane.object === wall && M._live[0].plane.normal.z > 0.99, 'the wall before the eye is the mirror');
        // Behind the glass there is still no picture.
        camera.position.set(2, 1.6, 0.5); camera.lookAt(2, 1.6, 2); camera.updateMatrixWorld(true);
        M.update(renderer, new THREE.Scene(), camera, [wall], null, null);
        assert.ok(!(M._live || []).some(entry => entry.plane.normal.z > 0.99), 'the room-side face is not drawn from behind it');
    } finally { Reactor3D.isWeakGpu = weak; M.reset(); }
});

test('a new map lets the mirror pictures go; a battle preview hands the map its reflections back', () => {
    const M = Reactor3D.Mirrors;
    let disposed = 0;
    const target = M.target(0, 2, 32, 32);
    target.addEventListener('dispose', () => disposed++);
    M._live = [{ slot: 0, plane: {}, texture: target.texture, matrix: new THREE.Matrix4() }];
    M.active = true;
    Reactor3D.Reflections.reset();
    assert.equal(disposed, 1, 'its render target is released');
    assert.equal(M._targets.size, 0);
    assert.equal(M._live, null);
    assert.equal(M.active, false);
    assert.equal(M.uniforms().rrMirrorOn0.value, 0);
    const battle = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_battle_room.js'), 'utf8');
    assert.match(battle, /this\.hostReflections = !!R\.Reflections\?\.wanted;[\s\S]{0,1400}?const make = staged => new R\.MapScene[\s\S]{0,2200}?try \{\s*this\.world = make\(\)/, 'read before the room\'s MapScene switches them off');
    assert.match(battle, /if\(this\.hostReflections&&root\.Reactor3D\?\.Reflections\)root\.Reactor3D\.Reflections\.wanted=true;/, 'and put back when the room goes');
    const core = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    assert.match(core, /if \(!this\._mirrorList\.list\.length\) return \[\];/, 'a map without mirrors skips the frustum every frame');
});

test('the reflection capture waits while nothing shiny is on screen, and goes on the frame something is', () => {
    global.self = global; global.window = global;
    require(path.resolve(__dirname, '..', '..', 'runtime/libs/three.js'));
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const F = R.Reflections;
    F.reset();
    F._frame++;
    assert.equal(F.idle(), false, 'a cube not yet whole is always taken');
    F._ready = true;
    F._frame++;
    assert.equal(F.idle(), true, 'whole, and nothing shiny drawn: the capture waits');
    F._capturing = true; F.bind({}); F._capturing = false;
    F._frame++;
    assert.equal(F.idle(), true, 'a capture\'s own draw does not count as shown');
    F.bind({});
    F._frame++;
    assert.equal(F.idle(), false, 'something shiny drew last frame: the capture goes on');
    F._frame++;
    assert.equal(F.idle(), true);
    const core = require('./helpers/runtime-3d-source.cjs').source3D();
    assert.match(core, /if \(reflections\) F\._frame\+\+;\n[\s\S]{0,400}?const turn = !F\._ready \|\| !\(F\.UPDATES_PER_FACE > 1\) \|\| \(\(F\._turn = \(F\._turn \|\| 0\) \+ 1\) % F\.UPDATES_PER_FACE\) === 0;\n\s+const wanted = reflections && !F\.idle\(\) && turn;/);
    assert.match(core, /const capture = wanted && \(/);
    // The editor waits the same way.
    const editor = fs.readFileSync(path.resolve(__dirname, '..', 'src', 'MapEditor3D.js'), 'utf8');
    assert.match(editor, /if \(reflections\.enabled\(\)\) reflections\._frame\+\+;[\s\S]{0,1400}?if \(!reflections\.idle\(\) && \(!moving \|\| this\._probeTurn\)\) \{/);
    F.reset();
});

test('reflection pictures are written as the main passes are (sRGB) and decoded where read; glass draws in one pass', () => {
    global.self = global; global.window = global;
    require(path.resolve(__dirname, '..', '..', 'runtime/libs/three.js'));
    const R = require(path.resolve(__dirname, '..', '..', 'runtime/reactor_3d.js'));
    const target = R.sharePassOutput(new THREE.WebGLRenderTarget(4, 4));
    assert.equal(target.isXRRenderTarget, true, 'output colour space follows the target, as the main passes');
    assert.equal(target.texture.colorSpace, THREE.SRGBColorSpace);
    assert.equal(target.texture.internalFormat, 'RGBA8', 'stored as bytes, decoded by the shader');
    const src = require('./helpers/runtime-3d-source.cjs').source3D();
    assert.match(src, /generateMipmaps: true, minFilter: THREE\.LinearMipmapLinearFilter, magFilter: THREE\.LinearFilter\n\s+\}\);\n\s+Reactor3D\.sharePassOutput\(this\._target\);/, 'the reflection cube');
    assert.match(src, /generateMipmaps: false \}\);\n\s+Reactor3D\.sharePassOutput\(target\);/, 'a mirror picture');
    assert.match(src, /= rrSRGBToLinear\(textureLod\(rrMirrorMap" \+ slot \+ ", rrMA, 0\.0\)\.rgb\) \* " \+ scale/, 'mirror pictures decoded');
    assert.match(src, /"\\tif \(rrEnvFlip > 0\.0\) rrEnv = rrSRGBToLinear\(rrEnv\);"/, 'a live capture decoded on shiny surfaces (the studio cube is decoded by the GPU)');
    assert.equal((src.match(/if \(rrEnvFlip > 0\.0\) rr(Under|EnvC) = rrSRGBToLinear\(rr(Under|EnvC)\);/g) || []).length, 2, 'and on water, above and below');
    assert.match(R.mirrorUniformDeclarations(), /#ifndef RR_SRGB_DECODE[\s\S]*vec3 rrSRGBToLinear\(vec3 c\)/);
    assert.match(src, /if \(look\.glass\) material\.forceSinglePass = true;/, 'glass is one draw, not a back pass and a front pass that change the material between them');
});

/** A room walled with mirror-finish slabs (the Demo's Mirror Room in small), a camera in it facing -z. */
function mirrorRoom() {
    const shiny = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    Reactor3D.setMaterialShine(shiny, Reactor3D.PIECE_FINISHES.mirror);
    const room = new THREE.Group();
    const wall = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 6, d), shiny); m.position.set(x, 3, z); m.userData.pieceChunk = 0; room.add(m); return m; };
    const walls = [wall(20, 1, 0, -10.5), wall(20, 1, 0, 10.5), wall(1, 20, -10.5, 0), wall(1, 20, 10.5, 0)];
    room.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200); camera.position.set(0, 1.6, 0); camera.lookAt(0, 1.6, -10); camera.updateMatrixWorld(true);
    return { walls, camera };
}

test('facing mirrors repeat without end: a deeper reflection reads the last frame\'s picture, never the one being drawn, and darkens (runtime 20261117.3)', () => {
    const { walls, camera } = mirrorRoom();
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    let current = null;
    const passes = [];
    const renderer = {
        getRenderTarget: () => current, setRenderTarget: t => { current = t; }, getDrawingBufferSize: v => v.set(640, 360),
        render() {
            const u = M.uniforms(), maps = [];
            for (let s = 0; s < Reactor3D.MIRROR_SLOTS; s++) if (u['rrMirrorOn' + s].value) maps.push(u['rrMirrorMap' + s].value);
            passes.push({ target: current, maps, gain: u.rrMirrorGain.value });
        }
    };
    try {
        M.reset();
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.equal(M._chosen.length, 4, 'facing one wall: the wall behind and both seen in its reflection have slots too');
        assert.equal(M._last.length, 4, 'this frame\'s pictures kept for the next');
        const first = passes.length;
        assert.ok(passes.every(p => p.gain === Reactor3D.MIRROR_BOUNCE_GAIN), 'every picture of a mirror is drawn a bounce darker');
        assert.equal(M.uniforms().rrMirrorGain.value, 1, 'the main view keeps its mirrors\' whole picture');
        const lastTextures = new Set(M._last.map(e => e.texture));
        passes.length = 0;
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.equal(passes.length, first, 'no draw more for the feedback');
        assert.ok(passes.every(p => !p.maps.includes(p.target && p.target.texture)), 'never a picture read while it is drawn');
        const deepest = passes.filter(p => p.maps.some(t => lastTextures.has(t)));
        assert.ok(deepest.length > 0, 'the deepest reflections take the last frame\'s pictures');
        Reactor3D.MIRROR_FEEDBACK = false;
        passes.length = 0;
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.ok(passes.some(p => p.maps.length === 0), 'switched off: the deepest picture shows the capture, as before');
    } finally { Reactor3D.MIRROR_FEEDBACK = true; Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('a mirror finish reads its picture at the bounce gain uniform; water keeps its own tint', () => {
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    assert.match(lighting, /rrMirrorPlane" \+ slot \+ "\.w\) < rrMirrorTolerance", "", "rrMirrorGain"\),/);
    assert.match(lighting, /"uniform float rrMirrorTolerance;",\s*"uniform float rrMirrorGain;",/);
    assert.equal(Reactor3D.Mirrors.uniforms().rrMirrorGain.value, 1);
});

test('each mirror also gets a small whole picture for deeper reflections and the capture: every part of its wall lies inside it (runtime 20261117.4)', () => {
    const { walls, camera } = mirrorRoom();
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    let current = null;
    const renderer = { getRenderTarget: () => current, setRenderTarget: t => { current = t; }, getDrawingBufferSize: v => v.set(640, 360), render() {} };
    try {
        M.reset();
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.equal(M._last.length, M._chosen.length, 'one whole picture a mirror');
        const own = new Set(M._live.map(e => e.texture));
        // Shaped like its wall (since runtime 20261125.1), about COVER_SIZE squared in pixels.
        assert.ok(M._last.every(e => !own.has(e.texture) && e.texture.image.width * e.texture.image.height <= M.COVER_SIZE * M.COVER_SIZE * 1.05), 'small, and apart from the view\'s own pictures');
        for (const entry of M._last) {
            const chosen = M._chosen.find(plane => plane.normal.dot(entry.normal) > 0.999);
            const box = chosen.coverBox || chosen.box, c = new THREE.Vector3(), p = new THREE.Vector4();
            for (let i = 0; i < 8; i++) {
                c.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
                c.addScaledVector(entry.normal, entry.d - c.dot(entry.normal));
                p.set(c.x, c.y, c.z, 1).applyMatrix4(entry.matrix);
                assert.ok(p.w > 0 && p.x / p.w >= -1e-3 && p.x / p.w <= 1.001 && p.y / p.w >= -1e-3 && p.y / p.w <= 1.001, 'a corner of the mirror inside its whole picture');
            }
        }
        // A capture's draw sees the mirrors at those pictures, a bounce darker; the view then has its own back.
        M.applyCapture(new THREE.Vector3(0, 1.6, 0));
        const u = M.uniforms();
        assert.equal(u.rrMirrorOn0.value, 2);
        assert.ok(M._last.some(e => e.texture === u.rrMirrorMap0.value));
        assert.equal(u.rrMirrorGain.value, Reactor3D.MIRROR_BOUNCE_GAIN);
        M.apply(true);
        assert.equal(u.rrMirrorOn0.value, 1);
        assert.equal(u.rrMirrorGain.value, 1);
    } finally { Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('looking into a corner of a mirror room: both walls get a full-size picture of their part of the view, and each one\'s reflection of the other is drawn from its own eye (runtime 20261125.2)', () => {
    // The Mirror Room (owner, 2026-11-25): the second wall in view was drawn at half size with nothing inside it drawn
    // anew, so its reflections were blurred, a frame late and seen from the wrong eye (ghosts of the party as it walked).
    const { walls, camera } = mirrorRoom();
    camera.position.set(-5, 1.6, 5); camera.lookAt(-10, 1.6, -10); camera.updateMatrixWorld(true);
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    let current = null;
    const passes = [];
    const renderer = {
        getRenderTarget: () => current, setRenderTarget: t => { current = t; }, getDrawingBufferSize: v => v.set(640, 360),
        render: (scene, cam) => passes.push({ target: current, eye: cam.position.clone(), viewport: current ? current.viewport.clone() : null })
    };
    try {
        M.reset();
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        const north = M._live.find(e => e.plane.normal.z > 0.999), west = M._live.find(e => e.plane.normal.x > 0.999);
        assert.equal(M._live.length, 2, 'the two walls on screen, and only they, are read by the view');
        assert.ok(north && west);
        for (const entry of [north, west]) {
            assert.equal(entry.texture.image.width, 640, 'at the view\'s size');
            assert.ok(entry.uv && (entry.uv.z - entry.uv.x) < 0.99, 'only its part of the view drawn');
        }
        // The corner: the eye reflected in one wall, then the other, either way round.
        const near = (a, b) => a.distanceTo(b) < 1e-6;
        assert.ok(passes.some(p => near(p.eye, new THREE.Vector3(-15, 1.6, -25))), 'the corner\'s reflection, drawn from its own eye');
        assert.ok(passes.length <= Reactor3D.MIRROR_DRAWS + M._chosen.length, 'within the frame\'s draws: ' + passes.length);
        // Every point of a wall on screen reads its picture inside the part that was drawn (the picture lies on the
        // view's pixels, left for right).
        const p = new THREE.Vector3(), q = new THREE.Vector4();
        for (const entry of [north, west]) {
            const n = entry.plane.normal;
            for (let a = -9.5; a <= 9.5; a += 1) for (let y = 0.25; y < 6; y += 0.5) {
                p.set(n.x ? -10 : a, y, n.x ? a : -10);
                const v = p.clone().project(camera);
                if (Math.abs(v.x) > 1 || Math.abs(v.y) > 1 || v.z > 1 || v.z < -1) continue;
                q.set(p.x, p.y, p.z, 1).applyMatrix4(entry.matrix);
                const u = q.x / q.w, w = q.y / q.w;
                assert.ok(u >= entry.uv.x - 1e-3 && u <= entry.uv.z + 1e-3 && w >= entry.uv.y - 1e-3 && w <= entry.uv.w + 1e-3,
                    `a point of the wall on screen (${p.toArray()}) reads inside the drawn part: ${u.toFixed(3)}, ${w.toFixed(3)} in ${entry.uv.toArray().map(x => x.toFixed(3))}`);
            }
        }
        // A middling GPU keeps to its fewer draws.
        Reactor3D.tier = () => 'middling';
        passes.length = 0;
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.ok(passes.length <= Reactor3D.MIRROR_DRAWS_MIDDLING + M._chosen.length, 'middling: ' + passes.length);
    } finally { Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('a door\'s jamb in a room of mirror walls gets its own picture, and no draw reads more than its slots (runtime 20261125.2)', () => {
    // The Mirror Room's doorway: its jambs are thin mirror faces across the opening. The four walls took the four
    // slots, and the jambs showed the capture's blur (owner, 2026-11-25).
    const { walls, camera } = mirrorRoom();
    const shiny = walls[0].material;
    const jamb = new THREE.Mesh(new THREE.BoxGeometry(1.2, 6, 0.2), shiny); jamb.position.set(-9.4, 3, 0); jamb.userData.pieceChunk = 0; jamb.updateMatrixWorld(true);
    camera.position.set(-6, 1.6, 4); camera.lookAt(-9.4, 1.6, 0); camera.updateMatrixWorld(true);
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    let current = null, most = 0;
    const renderer = {
        getRenderTarget: () => current, setRenderTarget: t => { current = t; }, getDrawingBufferSize: v => v.set(640, 360),
        render() { const u = M.uniforms(); let on = 0; for (let s = 0; s < Reactor3D.MIRROR_SLOTS; s++) if (u['rrMirrorOn' + s].value) on++; most = Math.max(most, on); }
    };
    try {
        M.reset();
        M.update(renderer, new THREE.Scene(), camera, walls.concat([jamb]), null, null);
        const isJamb = plane => plane.normal.z > 0.99 && Math.abs(plane.d - 0.1) < 0.01;
        assert.ok(M._chosen.length > Reactor3D.MIRROR_SLOTS, 'more planes than one draw\'s slots: ' + M._chosen.length);
        assert.ok(M._chosen.some(isJamb), 'the jamb\'s face toward the eye is one of them');
        assert.ok(M._live.some(entry => isJamb(entry.plane)), 'and the view reads its picture');
        assert.ok(most <= Reactor3D.MIRROR_SLOTS);
        assert.deepEqual(M._live.map(entry => entry.slot), M._live.map((entry, i) => i), 'the view\'s mirrors in slots from the first');
    } finally { Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('followers out of sight only for a first-person eye stand in the mirrors, then step out again (runtime 20261125.2)', () => {
    // The Mirror Room: followers bunched up behind the player blinked out of the party's reflections (owner, 2026-11-25).
    const follower = new THREE.Object3D(); follower.visible = false;
    const seen = [];
    const saved = Reactor3D.Mirrors.update;
    Reactor3D.Mirrors.update = () => seen.push(follower.visible);
    const mapScene = { mirrorCandidates: () => [{}], mirrorOnlyHidden: () => [follower], mirrorHidden: () => [], mirrorSubject: () => null };
    try {
        Reactor3D.prepareMirrors({ resetState() {} }, mapScene, new THREE.Scene(), new THREE.PerspectiveCamera(), 1);
        assert.deepEqual(seen, [true], 'shown while the mirrors are drawn');
        assert.equal(follower.visible, false, 'and out of the eye\'s view again after');
    } finally { Reactor3D.Mirrors.update = saved; }
    // (Which characters: the test of the player at the glass, below.)
});

test('the player stays in the mirror with the eye held inside its head against the glass (runtime 20261125.3)', () => {
    // Walking up to a mirror wall in first person: the eye is held back inside the head, the model hidden from it,
    // and the player's reflection went as the glass was reached and came back stepping away (owner, 2026-11-25).
    const player = { isTransparent: () => false }, follower = { isTransparent: () => false }, stranger = { isTransparent: () => false };
    const body = (visible) => { const o = new THREE.Object3D(); new THREE.Group().add(o); o.visible = visible; return o; };
    const own = body(false), theirs = body(false), shown = body(true), hidden = body(false);
    const scene = { _modelInstances: new Map([['p', { character: player, object: own }], ['f', { character: follower, object: theirs }], ['s', { character: stranger, object: shown }], ['h', { character: stranger, object: hidden }]]) };
    const saved = { hiddenBy: Reactor3D.characterHiddenByCamera, inside: Reactor3D.cameraInsideModel }, savedPlayer = global.$gamePlayer;
    global.$gamePlayer = player;
    Reactor3D.characterHiddenByCamera = (character, model) => model === true && (character === player || character === follower);
    Reactor3D.cameraInsideModel = () => false;
    try {
        assert.deepEqual(Reactor3D.MapScene.prototype.mirrorOnlyHidden.call(scene), [own, theirs], 'the player and a follower hidden only for the eye; one hidden for its own reasons stays hidden');
        // A third-person camera pulled inside the body: the same.
        Reactor3D.characterHiddenByCamera = () => false;
        Reactor3D.cameraInsideModel = (character) => character === player;
        assert.deepEqual(Reactor3D.MapScene.prototype.mirrorOnlyHidden.call(scene), [own]);
    } finally { Reactor3D.characterHiddenByCamera = saved.hiddenBy; Reactor3D.cameraInsideModel = saved.inside; global.$gamePlayer = savedPlayer; }
});

test('a face run up against a mirror wall stays off the glass in the mirror pictures, and only there (runtime 20261125.4)', () => {
    // A run leans the head forward: along a mirror wall the eyes went 0.05 tiles through the glass, each picture is cut
    // at the glass, and the mirror showed the inside of the head (Mirror Room, first person, owner, 2026-11-25).
    const M = Reactor3D.Mirrors, group = new THREE.Group(), body = new THREE.Object3D();
    group.add(body); body.position.set(5, 0, 1.5); group.updateMatrixWorld(true);
    body.__reactorLandmarks = { eyes: { node: body, offset: [0, 2.5, -0.55] } }; // eyes at z 0.95, the glass at z 1
    const glass = { normal: new THREE.Vector3(0, 0, 1), d: 1, box: new THREE.Box3(new THREE.Vector3(0, 0, 0.9), new THREE.Vector3(30, 18, 1.1)) };
    const moved = M.clearOfGlass([glass], [body]);
    const eyes = Reactor3D.modelLandmarkWorld(body, 'eyes');
    assert.ok(Math.abs(eyes.z - (1 + Reactor3D.MIRROR_GLASS_CLEAR)) < 1e-9, 'the eyes a face\'s depth off the glass: ' + eyes.z);
    M.restoreBodies(moved);
    assert.equal(body.position.z, 1.5, 'and back where the game stands it after the pictures');
    // Off the glass already, or past the wall's end: nothing moves.
    body.__reactorLandmarks.eyes.offset = [0, 2.5, -0.2];
    assert.equal(M.clearOfGlass([glass], [body]).length, 0);
    body.position.set(40, 0, 1.5); body.updateMatrixWorld(true); body.__reactorLandmarks.eyes.offset = [0, 2.5, -0.55];
    assert.equal(M.clearOfGlass([glass], [body]).length, 0, 'beyond the glass\'s end');
});

test('in the capture of a map with no sky, what shines reflects the dark, not the studio\'s sky (runtime 20261125.3)', () => {
    // The Mirror Room has no sky: a door's jamb, with no picture of its own, took the studio's pale sky into the capture,
    // and the mirrors showed it as a strip of sky (owner, 2026-11-25).
    const F = Reactor3D.Reflections, saved = { dark: Reactor3D.darkEnvMap, studio: Reactor3D.studioEnvMap, capturing: F._capturing, skyless: F._skyless };
    const dark = { name: 'dark' }, studio = { name: 'studio' };
    Reactor3D.darkEnvMap = () => dark; Reactor3D.studioEnvMap = () => studio;
    try {
        const u = F.uniforms(), renderer = {};
        F._capturing = true; F._skyless = true; F.bind(renderer);
        assert.equal(u.rrEnvMap.value, dark, 'no sky: the dark');
        F._skyless = false; F.bind(renderer);
        assert.equal(u.rrEnvMap.value, studio, 'a sky: the studio, as before');
        F._capturing = false; F._skyless = true; F.bind(renderer);
        assert.equal(u.rrEnvMap.value, studio, 'outside a capture (a preview, another renderer): the studio');
    } finally { Reactor3D.darkEnvMap = saved.dark; Reactor3D.studioEnvMap = saved.studio; F._capturing = saved.capturing; F._skyless = saved.skyless; F.uniforms().rrEnvMap.value = null; }
    const lighting = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d_lighting.js'), 'utf8');
    assert.match(lighting, /this\._skyless = !scene\.background && !\(dome && dome\.parent && dome\.visible !== false\);/, 'judged from the captured scene');
});

test('a mirror\'s whole picture is drawn from half the mirror\'s size off the glass, however close the eye stands (runtime 20261125.2)', () => {
    // From the eye a tenth of a tile off the glass, the room was squeezed to a point: a radial smear that flickered.
    const plane = { normal: new THREE.Vector3(0, 0, 1), d: 1, box: new THREE.Box3(new THREE.Vector3(1, 0, 0.9), new THREE.Vector3(31, 18, 1.1)) };
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200); camera.position.set(22.5, 2.7, 1.13); camera.lookAt(22.5, 2.7, 0); camera.updateMatrixWorld(true);
    const cam = new THREE.PerspectiveCamera(), matrix = new THREE.Matrix4();
    assert.ok(Reactor3D.Mirrors.coverCamera(camera, plane, cam, matrix));
    const behind = plane.d - cam.position.z, half = 0.5 * Math.hypot(30, 18);
    assert.ok(Math.abs(behind - half) < 1e-6, 'half the mirror\'s size behind the glass: ' + behind);
    // Every corner of the glass still inside the picture.
    const p = new THREE.Vector4();
    for (const [x, y] of [[1, 0], [31, 0], [1, 18], [31, 18]]) {
        p.set(x, y, 1, 1).applyMatrix4(matrix);
        assert.ok(p.w > 0 && p.x / p.w > -1e-3 && p.x / p.w < 1.001 && p.y / p.w > -1e-3 && p.y / p.w < 1.001, 'corner ' + x + ',' + y);
    }
});

test('standing near a wall and looking into a corner, each mirror\'s whole picture still takes in all of its wall, every chunk of it (runtime 20261125.1)', () => {
    // The Mirror Room's corners showed a black wedge that moved from one wall to the other as the view turned
    // (owner, 2026-11-25): the whole picture's camera stopped at 160 degrees, and a chunk of the wall seen edge-on
    // was left out of it, so the reflections near a corner read past its edge.
    const shiny = Reactor3D.litMaterial(new THREE.MeshBasicMaterial());
    Reactor3D.setMaterialShine(shiny, Reactor3D.PIECE_FINISHES.mirror);
    const room = new THREE.Group();
    const wall = (w, d, x, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, 6, d), shiny); m.position.set(x, 3, z); m.userData.pieceChunk = 0; room.add(m); return m; };
    // The left wall in two chunks, as a map's walls are.
    const walls = [wall(20, 1, 0, -10.5), wall(20, 1, 0, 10.5), wall(1, 10, -10.5, -5), wall(1, 10, -10.5, 5), wall(1, 20, 10.5, 0)];
    room.updateMatrixWorld(true);
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 200);
    camera.position.set(-9, 1.6, 9); camera.lookAt(-10, 1.6, -10); camera.updateMatrixWorld(true);
    const M = Reactor3D.Mirrors, weak = Reactor3D.isWeakGpu, tier = Reactor3D.tier;
    Reactor3D.isWeakGpu = () => false; Reactor3D.tier = () => 'full';
    let current = null;
    const renderer = { getRenderTarget: () => current, setRenderTarget: t => { current = t; }, getDrawingBufferSize: v => v.set(640, 360), render() {} };
    try {
        M.reset();
        M.update(renderer, new THREE.Scene(), camera, walls, null, null);
        assert.ok(M._last.length >= 2, 'the wall ahead and the one beside are mirrors');
        const left = M._last.find(e => e.normal.x > 0.999);
        assert.ok(left, 'the left wall has a whole picture');
        const c = new THREE.Vector3(), p = new THREE.Vector4();
        for (const entry of M._last) {
            // Every corner of every wall on this plane (both chunks of the left wall), not just the boxes it weighed.
            for (const mesh of walls) {
                const box = new THREE.Box3().setFromObject(mesh);
                const face = entry.normal.x > 0.5 ? box.max.x : entry.normal.x < -0.5 ? -box.min.x : entry.normal.z > 0.5 ? box.max.z : -box.min.z;
                if (Math.abs(face - entry.d) > 0.05) continue;
                for (let i = 0; i < 8; i++) {
                    c.set(i & 1 ? box.max.x : box.min.x, i & 2 ? box.max.y : box.min.y, i & 4 ? box.max.z : box.min.z);
                    c.addScaledVector(entry.normal, entry.d - c.dot(entry.normal));
                    p.set(c.x, c.y, c.z, 1).applyMatrix4(entry.matrix);
                    assert.ok(p.w > 0 && p.x / p.w >= -1e-3 && p.x / p.w <= 1.001 && p.y / p.w >= -1e-3 && p.y / p.w <= 1.001,
                        `a corner of the wall at ${c.toArray().map(v => v.toFixed(1))} inside its whole picture (${(p.x / p.w).toFixed(3)}, ${(p.y / p.w).toFixed(3)})`);
                }
            }
        }
    } finally { Reactor3D.isWeakGpu = weak; Reactor3D.tier = tier; M.reset(); }
});

test('the mirror ahead has its picture before the walls beside it, and keeps it; a pane behind a wall, and water on a weak GPU, take none', () => {
    const M = Reactor3D.Mirrors, panels = Reactor3D.mirrorPanels, chosen = M._chosen;
    // A long room: glass ahead (small, far) and down both sides (large, near).
    const wall = (normal, min, max) => {
        const object = new THREE.Object3D(), box = new THREE.Box3(new THREE.Vector3(...min), new THREE.Vector3(...max)), n = new THREE.Vector3(...normal);
        object.userData.pieceChunk = 0; object.panels = [{ normal: n, d: n.dot(box.min), box, area: 40 }];
        return object;
    };
    const ahead = wall([0, 0, 1], [-4, 0, -12], [4, 5, -12]), left = wall([1, 0, 0], [-4, 0, -12], [-4, 5, 20]), right = wall([-1, 0, 0], [4, 0, -12], [4, 5, 20]);
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.1, 200);
    camera.position.set(0, 2, 0); camera.updateMatrixWorld(true);
    const water = new THREE.Object3D();
    water.userData = { water: { level: 0 }, __rrWaterBox: new THREE.Box3(new THREE.Vector3(-4, 0, -12), new THREE.Vector3(4, 0, -2)),
        rrMirrorPlane: { normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3() } };
    try {
        Reactor3D.mirrorPanels = object => object.panels;
        M._chosen = null;
        const all = M.choose(camera, [left, right, ahead], null, false, 8);
        assert.equal(all.length, 3, 'every wall of the room has one');
        M._chosen = all;
        assert.deepEqual(M.choose(camera, [left, right, ahead], null, false, 8).map(p => p.object), all.map(p => p.object), 'the same next frame');
        M._chosen = null;
        assert.ok(!M.choose(camera, [left, right, ahead], null, false, 8, object => object === left).some(p => p.object === left && p.primary), 'behind a wall: none of its own');
        const asked = [];
        M.choose(camera, [left, right, ahead], null, false, 8, object => { asked.push(object); return false; });
        camera.rotation.y = Math.PI; camera.updateMatrixWorld(true);
        M.choose(camera, [ahead], null, false, 8, () => assert.fail('a pane off screen is not asked about'));
        camera.rotation.y = 0; camera.updateMatrixWorld(true);
        assert.ok(asked.includes(ahead));
        // The side of a pane 8 hundredths of a tile thick.
        const edge = wall([1, 0, 0], [-1, 1, -6], [-1, 3.4, -5.92]);
        edge.panels[0].area = 2.4 * 0.08;
        assert.equal(M.choose(camera, [edge], null, false, 8), null, 'a thin edge is no mirror');
        assert.equal(M.choose(camera, [water], null, true, 2), null);
        assert.equal(M.choose(camera, [water], null, false, 2)[0].object, water);
    } finally { Reactor3D.mirrorPanels = panels; M._chosen = chosen; }
});

test('an effect picture read back by a worker stays on its anchor, and a quad used again starts with a picture of its own', () => {
    const C = Reactor3D.EffectCopy, E = Reactor3D.EffekseerScene;
    const shown = { x0: 0.4, y0: 0.3, sw: 0.2, sh: 0.4, x: 0.5, y: 0.5, w: 20 }, min = new THREE.Vector2(), size = new THREE.Vector2();
    C.place(shown, 0.6, 0.5, 10, min, size);
    for (const [is, was] of [[min.x, 0.4], [min.y, 0.1], [size.x, 0.4], [size.y, 0.8]]) assert.ok(Math.abs(is - was) < 1e-9, 'moved with the anchor, twice the size at half the distance');
    // The reactor core's beam was lost at its second loop: the new texture never had its first picture.
    const scene = {}, quad = E.quadFor({}, scene);
    quad._texInited = true; E._quadPools.set(scene, [quad]);
    assert.equal(E.quadFor({}, scene), quad);
    assert.equal(quad._texInited, false);
});

test('the outline of a player behind something leaves the stencil test off: what PIXI drew next was thrown away, a black screen on WebGL', () => {
    const manager = globalThis.SceneManager, X = Reactor3D.XRaySilhouette;
    const scene = new THREE.Scene(), body = new THREE.Group(), mesh = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial());
    body.add(mesh); scene.add(body); scene.updateMatrixWorld(true);
    const asked = [], drawn = [];
    const renderer = { autoClear: true, clearStencil() {}, render: drawnScene => drawn.push(drawnScene.children.length), state: { buffers: { stencil: { setTest: on => asked.push(on) } } } };
    globalThis.SceneManager = { _scene: { _spriteset: { _reactor3d: { camera: {}, scene: { _scene: scene, _modelInstances: new Map([['p', { object: body }]]) } } } } };
    try { X.renderWebGL(renderer, scene, new THREE.PerspectiveCamera()); } finally { globalThis.SceneManager = manager; }
    assert.deepEqual(drawn, [1, 1]);
    assert.equal(asked.at(-1), false);
    assert.equal(renderer.autoClear, true);
});

test('the outline of a player behind something is left out while the card counts no pixel of it, and asked about again', () => {
    const W = Object.assign(Object.create(Reactor3D.OutlineWatch), { _of: null }), map = {};
    assert.equal(W.turn(map), 2, 'a new map is asked about, and drawn');
    W.asked();
    assert.equal(W.turn(map), 1, 'drawn until there is an answer');
    W.answer(false);
    const turns = Array.from({ length: 8 }, () => W.turn(map));
    assert.equal(turns.filter(turn => turn === 2).length, 2, 'every fourth frame asks');
    assert.equal(turns.filter(turn => turn === 1).length, 0, 'and the rest draw nothing');
    W.answer(true);
    assert.ok(W.turn(map) > 0, 'something in the way: drawn every frame');

    const camera = new THREE.PerspectiveCamera(), at = (x, z) => { const o = new THREE.Object3D(); o.userData.glbSize = { x: 1, y: 2, z: 1 }; o.position.set(x, 0, z); o.updateMatrixWorld(); return o; };
    camera.updateMatrixWorld();
    assert.equal(W.before(camera, at(0, -20), at(0, -10)), true, 'a figure between the eye and the player is marked');
    assert.equal(W.before(camera, at(0, -20), at(0, -20)), true, 'and one on the same spot');
    assert.equal(W.before(camera, at(0, -20), at(0, -40)), false, 'not one behind');
    assert.equal(W.before(camera, at(0, -20), at(20, -10)), false, 'nor one off to the side');
});

test('a prop drawn once for many places is lit and tinted by the water where each one stands', () => {
    const shader = { uniforms: {}, vertexShader: THREE.ShaderLib.basic.vertexShader, fragmentShader: THREE.ShaderLib.basic.fragmentShader };
    Reactor3D.injectLightShader(shader, null, new THREE.MeshBasicMaterial());
    Reactor3D.injectWaterVolume(null, shader);
    for (const name of ['vRRWorldPos', 'vRRWaterPos']) {
        assert.ok(shader.vertexShader.includes('#ifdef USE_INSTANCING\n\t' + name + ' = (modelMatrix * instanceMatrix * vec4(transformed, 1.0)).xyz;'), name);
    }
});

test('a light set just inside a solid block shines from its nearest open side; one in the open, or carried, stays', () => {
    const map = { width: 10, height: 10, data: [], reactor3d: {} }, R = Object.create(Reactor3D);
    R.pieceIndex = () => map.index || (map.index = {});
    R.pieceSolidAt = (_, x, y, z) => x > 4 && x < 6 && z > 2 && z < 8 && y < 3;
    const out = R.lightWayOut(map, { id: 'fire', type: 'point' }, 5.8, 1, 5);
    assert.ok(out.x > 6.1 && out.x < 6.45 && out.z === 5, 'out of the near face');
    assert.equal(R.lightWayOut(map, { id: 'lamp', type: 'point' }, 8, 1, 5), null);
    assert.equal(R.lightWayOut(map, { id: 'torch', type: 'point', attached: true }, 5.8, 1, 5), null);
    R.LIGHT_WAY_OUT = 0.5;
    assert.equal(R.lightWayOut(map, { id: 'deep', type: 'point' }, 5, 1, 5), null, 'too deep to be meant for the outside');
});
