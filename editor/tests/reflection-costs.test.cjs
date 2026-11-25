/**
 * What the reflections cost per frame: a water mirror draws only the part of
 * its picture the water on screen can read, at the same pixels as the whole
 * picture, and the reflection capture's face for an update waits for a
 * refresh with no update.
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
require(path.join(repoRoot, 'runtime', 'libs', 'three.js'));
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));
const THREE = global.THREE;

const M = Reactor3D.Mirrors, F = Reactor3D.Reflections, sight = Reactor3D.WaterSight;

/** A water sheet of `w` x `d` tiles at (x, z), level y, as addWater makes one: in a group, watched. */
function sheet(x, z, w, d, y, look = 0.15) {
    const geometry = new THREE.PlaneGeometry(w, d, w, d);
    geometry.rotateX(-Math.PI / 2);
    geometry.translate(x + w / 2, y, z + d / 2);
    const material = new THREE.MeshBasicMaterial();
    material.userData.rrWaterLook = new THREE.Vector4(1, look, 0, 0);
    const mesh = new THREE.Mesh(geometry, material);
    mesh.userData.water = { level: y };
    const group = new THREE.Group();
    group.add(mesh);
    group.updateMatrixWorld(true);
    sight.watch(mesh);
    return mesh;
}

/** A camera above (x, z) looking down at 40 degrees toward +z, 16:9. */
function eye(x, z) {
    const camera = new THREE.PerspectiveCamera(50, 16 / 9, 0.5, 400);
    camera.position.set(x, 8, z - 8);
    camera.lookAt(x, 0, z + 2);
    camera.updateMatrixWorld(true);
    return camera;
}

const plane = (object, y = 0) => ({ object, normal: new THREE.Vector3(0, 1, 0), point: new THREE.Vector3(0, y, 0), d: y });

function clean() {
    if (sight.sheets) sight.sheets.clear();
    M.WATER_AREA = true;
}

test('a water plane draws only where water at its level can be on screen, widened by the ripple', () => {
    clean();
    const pond = sheet(-2, 4, 4, 4, 0);
    const camera = eye(0, 0);
    const area = M.waterArea(plane(pond), camera);
    assert.ok(area.x1 > area.x0 && area.y1 > area.y0, 'something in view');
    assert.ok((area.x1 - area.x0) * (area.y1 - area.y0) < 4 * 0.6, 'well short of the whole view: ' + JSON.stringify(area));
    // Every water fragment's lookup lands inside: each corner of the sheet, moved by the most a ripple can move it.
    const reach = 2 * (0.035 + 0.1 * 0.15);
    const p = new THREE.Vector3();
    for (const [cx, cz] of [[-2, 4], [2, 4], [-2, 8], [2, 8], [0, 6]]) {
        p.set(cx, 0, cz).project(camera);
        assert.ok(p.x - reach >= area.x0 - 1e-6 && p.x + reach <= area.x1 + 1e-6, 'x of ' + cx + ',' + cz);
        assert.ok(p.y - reach >= area.y0 - 1e-6 && p.y + reach <= area.y1 + 1e-6, 'y of ' + cx + ',' + cz);
    }
    clean();
});

test('a pond off to one side: its picture is drawn where the reflected eye sees it, the other side of the view (runtime 20261125.2)', () => {
    // A reflected eye sees a point of the glass where the eye did, left for right. The water's area had been used
    // as it was, so a pond on the left drew its picture on the right, and its lookups fell past it to the capture.
    clean();
    const pond = sheet(-14, 4, 4, 4, 0);
    const camera = eye(0, 0);
    const water = plane(pond);
    water.area = M.waterArea(water, camera);
    assert.ok(water.area.x0 > 0.3, 'the pond is to one side of the view: ' + JSON.stringify(water.area));
    const foot = M.footprint(camera, water, M.SCREEN, true);
    assert.ok(foot && foot.x1 < -0.3, 'its picture is drawn on the other: ' + JSON.stringify(foot));
    const out = new THREE.PerspectiveCamera(), matrix = new THREE.Matrix4();
    assert.ok(M.reflect(camera, water.normal, water.point, out, matrix));
    const q = new THREE.Vector4(), seen = new THREE.Vector3();
    let checked = 0;
    for (const [cx, cz] of [[-14, 4], [-10, 4], [-14, 8], [-10, 8], [-12, 6], [-11, 5], [-13, 7]]) {
        // (What is on screen: the picture is read only there.)
        seen.set(cx, 0, cz).project(camera);
        if (Math.abs(seen.x) > 1 || Math.abs(seen.y) > 1) continue;
        checked++;
        q.set(cx, 0, cz, 1).applyMatrix4(out.matrixWorldInverse).applyMatrix4(out.projectionMatrix);
        const x = q.x / q.w, y = q.y / q.w;
        assert.ok(x >= foot.x0 && x <= foot.x1 && y >= foot.y0 && y <= foot.y1, `the pond at ${cx},${cz} lies in its picture's drawn part: ${x.toFixed(3)}, ${y.toFixed(3)}`);
    }
    assert.ok(checked >= 3, 'some of the pond is on screen');
    clean();
});

test('another sheet at the level reads the slot too; one at another level, or out of view, does not', () => {
    clean();
    const pond = sheet(-2, 4, 4, 4, 0);
    const camera = eye(0, 0);
    const alone = M.waterArea(plane(pond), camera);
    sheet(4, 14, 3, 3, 0);
    const both = M.waterArea(plane(pond), camera);
    assert.ok(both.x1 > alone.x1 + 0.01 || both.y1 > alone.y1 + 0.01, 'a second pool at the level widens the area: ' + JSON.stringify([alone, both]));
    clean();
    const pond2 = sheet(-2, 4, 4, 4, 0);
    sheet(4, 14, 3, 3, 6);
    sheet(-2, -40, 4, 4, 0);
    assert.deepEqual(M.waterArea(plane(pond2), camera), alone, 'a higher lake and one behind the eye are left out');
    // A hidden sheet is not drawn, so reads nothing.
    clean();
    const hidden = sheet(-2, 4, 4, 4, 0);
    hidden.parent.visible = false;
    const empty = M.waterArea(plane(hidden), camera);
    assert.ok(!(empty.x1 > empty.x0), 'no water in view: an empty area');
    clean();
});

test('the whole picture when it is not water, the switch is off, or the eye stands over the water it sees', () => {
    clean();
    const pond = sheet(-2, 4, 4, 4, 0);
    const camera = eye(0, 0);
    const model = new THREE.Mesh();
    assert.equal(M.waterArea(plane(model), camera), null, 'a mirror model keeps its whole picture');
    M.WATER_AREA = false;
    assert.equal(M.waterArea(plane(pond), camera), null);
    M.WATER_AREA = true;
    // A lake all round the eye: the area reaches every edge, and as whole pixels that is the whole picture.
    clean();
    const lake = sheet(-60, -60, 120, 120, 0);
    const all = M.waterArea(plane(lake), camera);
    assert.equal(M.pixelArea(all, 1440, 810), null);
    clean();
});

test('the narrowed eye puts every point on the pixel the whole picture had it on, and culls what lies outside', () => {
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.5, 300);
    camera.position.set(3, 5, -4);
    camera.lookAt(0, 0, 10);
    camera.updateMatrixWorld(true);
    const width = 1440, height = 810;
    const area = M.pixelArea({ x0: -0.8, y0: -0.9, x1: 0.1, y1: -0.2 }, width, height);
    assert.ok(area && area.w > 0 && area.w < width && area.h < height);
    const target = new THREE.WebGLRenderTarget(width, height);
    const whole = camera.projectionMatrix.clone();
    M.narrow(camera, target, area, width, height);
    assert.equal(target.scissorTest, true);
    assert.deepEqual([target.viewport.x, target.viewport.y, target.viewport.z, target.viewport.w], [area.x, area.y, area.w, area.h]);
    const toPixel = (projection, point, inArea) => {
        const v = point.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(projection);
        return inArea ? [area.x + (v.x + 1) / 2 * area.w, area.y + (v.y + 1) / 2 * area.h, v.z] : [(v.x + 1) / 2 * width, (v.y + 1) / 2 * height, v.z];
    };
    for (const point of [new THREE.Vector3(0, 0, 10), new THREE.Vector3(-4, 1, 6), new THREE.Vector3(2, -1, 20)]) {
        const a = toPixel(whole, point, false), b = toPixel(camera.projectionMatrix, point, true);
        assert.ok(Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6, 'same pixel: ' + a + ' / ' + b);
        assert.ok(Math.abs(a[2] - b[2]) < 1e-9, 'same depth');
    }
    // Culling sees only the area: a point in the whole view but outside it is outside the narrowed frustum.
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const outside = new THREE.Vector3(0.9, 0.9, 0.5).unproject(Object.assign(camera.clone(), { projectionMatrix: whole, projectionMatrixInverse: whole.clone().invert() }));
    assert.equal(frustum.containsPoint(outside), false);
    M.widen(camera, target, width, height);
    assert.ok(camera.projectionMatrix.equals(whole));
    assert.equal(target.scissorTest, false);
    assert.deepEqual([target.viewport.z, target.viewport.w], [width, height]);
    // What a lookup may read: half a texel inside the drawn pixels.
    assert.ok(Math.abs(area.uv.x - (area.x + 0.5) / width) < 1e-12 && Math.abs(area.uv.w - (area.y + area.h - 0.5) / height) < 1e-12);
});

test('a lookup outside the drawn part keeps the capture: the shader tests the slot\'s area', () => {
    const glsl = Reactor3D.mirrorLookup('rrEnv', () => 'true', '', '1.0');
    // Since 2026-11-14 a lookup a little past the area reads the area's edge (a view turned since the picture was drawn);
    // further off, and with an empty area, the capture is kept.
    // (Since 2026-11-17 a slot at 2, the last frame's picture, reads only where it was drawn and is dark past it.)
    assert.match(glsl, /vec2 rrMA = clamp\(rrMU, rrMirrorArea0\.xy, rrMirrorArea0\.zw\);\s*float rrMR = rrMirrorOn0 > 1\.5 \? 0\.0001 : 0\.100;\s*if \(rrMC\.w > 0\.0 && rrMirrorArea0\.z > rrMirrorArea0\.x && all\(lessThan\(abs\(rrMU - rrMA\), vec2\(rrMR\)\)\)\)/);
    assert.match(glsl, /\telse if \(rrMirrorOn0 > 1\.5\) rrEnv = vec3\(0\.0\);/);
    assert.match(Reactor3D.mirrorUniformDeclarations(), /uniform vec4 rrMirrorArea0;/);
    const u = M.uniforms();
    u.rrMirrorArea1.value.set(0.2, 0.2, 0.4, 0.4);
    M.clear();
    assert.deepEqual(u.rrMirrorArea1.value.toArray(), [0, 0, 1, 1], 'a cleared slot reads its whole picture');
    M._live = [{ slot: 0, plane: plane(new THREE.Mesh()), texture: M.dummy(), matrix: new THREE.Matrix4(), uv: new THREE.Vector4(0.1, 0.2, 0.3, 0.4) }];
    M.active = true; M._applied = null;
    M.apply(true);
    assert.deepEqual(u.rrMirrorArea0.value.toArray().map(v => +v.toFixed(6)), [0.1, 0.2, 0.3, 0.4]);
    M.reset();
});

test('an update\'s capture face waits for a refresh with no update, or is drawn with the next update', () => {
    const faces = [];
    const kept = { update: F.update, enabled: F.enabled, wanted: F.wanted, UPDATES_PER_FACE: F.UPDATES_PER_FACE };
    F.reset();
    // A face every update, as this sequence counts them; the game's one in two is checked at the end.
    F.UPDATES_PER_FACE = 1;
    F.wanted = true;
    F.enabled = () => true;
    F.update = function() { faces.push('face'); };
    const renderer = { resetState() {} }, camera = new THREE.PerspectiveCamera(), scene = new THREE.Scene();
    const mapScene = { reflectionProbe: () => ({ position: new THREE.Vector3() }), mirrorCandidates: () => [] };
    const update = () => Reactor3D.prepareReflections(renderer, mapScene, scene, camera, 1);
    try {
        // Not yet whole: every update draws its face at once.
        update();
        assert.equal(faces.length, 1);
        F._ready = true;
        F._shownFrame = 1e9;
        // Whole: the update leaves its face, a refresh with no update takes it, and only once.
        update();
        assert.equal(faces.length, 1, 'left for a spare refresh');
        F.takeOwed(renderer, mapScene, scene);
        assert.equal(faces.length, 2);
        F.takeOwed(renderer, mapScene, scene);
        assert.equal(faces.length, 2, 'nothing owed twice');
        // No spare refresh came: the next update draws the owed face, and leaves its own.
        update();
        update();
        assert.equal(faces.length, 3, 'never more than one face an update, never fewer over two');
        assert.ok(F._owed);
        // Another map's scene asks nothing of it.
        F.takeOwed(renderer, { reflectionProbe: mapScene.reflectionProbe }, scene);
        assert.equal(faces.length, 3);
        // Off: each update draws its own.
        F.SPARE_REFRESH = false;
        update(); update();
        assert.equal(faces.length, 5);
        assert.equal(F._owed, null);
        F.SPARE_REFRESH = true;
        // Nothing shiny shown: nothing owed.
        F._shownFrame = -1;
        update(); update();
        assert.equal(F._owed, null);
        F.reset();
        assert.equal(F._owed, null, 'a new map owes nothing');
        // As the game ships it: once the cube is whole only every second update has a face to leave.
        assert.equal(kept.UPDATES_PER_FACE, 2);
        F.UPDATES_PER_FACE = 2;
        F.wanted = true; F._ready = true; F._shownFrame = 1e9; F._turn = 0;
        const before = faces.length;
        let left = 0;
        for (let i = 0; i < 6; i++) { update(); if (F._owed) { left++; F.takeOwed(renderer, mapScene, scene); } }
        assert.equal(left, 3, 'three of six updates leave a face');
        assert.equal(faces.length, before + 3, 'and each is drawn once, on a spare refresh');
    } finally {
        Object.assign(F, kept);
        F.SPARE_REFRESH = true;
        F.reset();
    }
});

test('the viewport hands a refresh with no update the owed face, once, and the editor halves the capture while its view moves', () => {
    const core = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_3d.js'), 'utf8');
    const at = core.indexOf('Reactor3D.Viewport.prototype.renderPass = function');
    const body = core.slice(at, core.indexOf('\n};', at));
    assert.match(body, /this\._matrixFrame = frame;\n\s*if \(typeof Graphics !== "undefined"\) this\._spareRefresh = Graphics\.refreshCount;/, 'the update\'s own refresh is not a spare one');
    assert.match(body, /\} else if \(typeof Graphics !== "undefined" && this\._spareRefresh !== Graphics\.refreshCount\) \{\n[^\n]*\n\s*this\._spareRefresh = Graphics\.refreshCount;\n\s*const owed = this\._owedWork && this\._owedWork\.length \? this\._owedWork\.shift\(\) : null;\n\s*if \(owed\) owed\(\);\n\s*else if \(Reactor3D\.Reflections\) Reactor3D\.Reflections\.takeOwed\(this\._renderer, mapScene, scene\);/, 'a spare refresh takes the update\'s owed work first, then a reflection face');
    const coreJs = fs.readFileSync(path.join(repoRoot, 'runtime', 'reactor_core.js'), 'utf8');
    const tickAt = coreJs.indexOf('Graphics._onTick = function'), tick = coreJs.slice(tickAt, coreJs.indexOf('\n};', tickAt));
    const start = tick.indexOf('this._fpsCounter.startTick();'), refresh = tick.indexOf('this.refreshCount++;'), pacing = tick.indexOf('pacing.begin(');
    assert.ok(start >= 0 && refresh > start && pacing > refresh, 'a refresh is counted after its counter starts and before presentation uses it');
    const editor = fs.readFileSync(path.join(repoRoot, 'editor', 'src', 'MapEditor3D.js'), 'utf8');
    assert.match(editor, /static PROBE_HALF_WHILE_MOVING = true;/);
    assert.match(editor, /const moving = this\._drawActive && MapEditor3D\.PROBE_HALF_WHILE_MOVING;\n\s*if \(moving\) this\._probeTurn = !this\._probeTurn;[\s\S]{0,1200}?if \(!reflections\.idle\(\) && \(!moving \|\| this\._probeTurn\)\)/);
});
