(async () => {
    // A prototype in the page, before anything is built in the runtime: each large rigid mesh is cut into spatial
    // pieces (a grid over its box, each piece a mesh of its own with its own vertices), the whole mesh leaves the
    // view's layer (it still casts and collides) and the pieces are drawn in its place, so the pieces out of view are
    // not drawn. Timed by turns, pieces and whole, at Low and Medium. Everything is put back.
    const args = Object.assign({ cells: 4, minTriangles: 100000, minTiles: 6, settings: ["low", "medium"], seconds: 4, rounds: 3 }, globalThis.__probeArgs || {});
    const Q = Reactor3D.Quality, clock = Q.GpuClock, viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const was = { setting: ConfigManager.graphicsQuality, tickBegin: Q.tickBegin, render: r.render, direct: r.renderBufferDirect };
    const cut = [], buildStart = performance.now();
    const targets = [];
    scene.traverseVisible(object => {
        if (!object.isMesh || object.isSkinnedMesh || object.isInstancedMesh || !object.geometry || !object.geometry.index || Array.isArray(object.material)) return;
        const g = object.geometry; if (g.index.count / 3 < args.minTriangles || g.attributes.position.isInterleavedBufferAttribute) return;
        if (!g.boundingBox) g.computeBoundingBox();
        const world = new THREE.Box3().copy(g.boundingBox).applyMatrix4(object.matrixWorld), extent = new THREE.Vector3().subVectors(world.max, world.min);
        if (Math.max(extent.x, extent.y, extent.z) < args.minTiles) return;
        targets.push(object);
    });
    for (const object of targets) {
        const g = object.geometry, index = g.index.array, p = g.attributes.position.array, b = g.boundingBox, n = args.cells, size = new THREE.Vector3().subVectors(b.max, b.min);
        const cellOf = (x, lo, s) => Math.min(n - 1, Math.max(0, Math.floor((x - lo) / (s || 1) * n)));
        const lists = new Map();
        for (let t = 0; t < index.length; t += 3) {
            const a = index[t] * 3, c = index[t + 1] * 3, d = index[t + 2] * 3;
            const k = cellOf((p[a] + p[c] + p[d]) / 3, b.min.x, size.x) + n * (cellOf((p[a + 1] + p[c + 1] + p[d + 1]) / 3, b.min.y, size.y) + n * cellOf((p[a + 2] + p[c + 2] + p[d + 2]) / 3, b.min.z, size.z));
            let list = lists.get(k); if (!list) lists.set(k, list = []); list.push(index[t], index[t + 1], index[t + 2]);
        }
        const pieces = [], count = g.attributes.position.count, map = new Int32Array(count);
        for (const list of lists.values()) {
            map.fill(-1); let m = 0; const out = new Uint32Array(list.length);
            for (let i = 0; i < list.length; i++) { const vtx = list[i]; let to = map[vtx]; if (to < 0) to = map[vtx] = m++; out[i] = to; }
            const keep = new Uint32Array(m); for (let vtx = 0; vtx < count; vtx++) if (map[vtx] >= 0) keep[map[vtx]] = vtx;
            const piece = new THREE.BufferGeometry();
            for (const name in g.attributes) { const a = g.attributes[name], sz = a.itemSize, from = a.array, into = new from.constructor(m * sz);
                for (let j = 0; j < m; j++) { const o = keep[j] * sz, t = j * sz; for (let c = 0; c < sz; c++) into[t + c] = from[o + c]; }
                piece.setAttribute(name, new THREE.BufferAttribute(into, sz, a.normalized)); }
            piece.setIndex(new THREE.BufferAttribute(m < 65536 ? Uint16Array.from(out) : out, 1));
            piece.computeBoundingBox(); piece.computeBoundingSphere();
            const mesh = new THREE.Mesh(piece, object.material);
            mesh.name = "piece"; mesh.castShadow = false; mesh.receiveShadow = object.receiveShadow; mesh.renderOrder = object.renderOrder; mesh.raycast = () => {}; mesh.visible = false;
            mesh.userData = Object.assign({}, object.userData, { rrPiece: true });
            mesh.layers.mask = object.layers.mask;
            object.add(mesh); pieces.push(mesh);
        }
        cut.push({ object, pieces, layers: object.layers.mask, triangles: index.length / 3 });
    }
    const buildMs = performance.now() - buildStart;
    const use = on => { for (const c of cut) { if (on) c.object.layers.disable(0); else c.object.layers.mask = c.layers; for (const piece of c.pieces) piece.visible = on; } };
    Q.tickBegin = function(now) { was.tickBegin.call(this, now); if (this.gpuClock) this.GpuClock.begin(); };
    let drew = false, draws = 0, tris = 0;
    r.render = function(sc, cam) { if (sc === scene && cam && cam.isPerspectiveCamera) drew = true; return was.render.apply(this, arguments); };
    r.renderBufferDirect = function(cam, sc, geometry, material, object) { draws++; const all = geometry.index ? geometry.index.count : 0, range = geometry.drawRange; tris += Math.max(0, Math.min(all - (range.start || 0), Number.isFinite(range.count) ? range.count : all)) / 3; return was.direct.apply(this, arguments); };
    const turn = async (setting, on) => {
        ConfigManager.graphicsQuality = setting; use(on);
        await wait(3000);
        let n = 0, pics = 0, work = 0; const sum0 = clock._sum, count0 = clock._count, t0 = performance.now(); drew = false; draws = 0; tris = 0; let now = t0;
        while (now - t0 < args.seconds * 1000) { await frame(); now = performance.now(); n++; work += Graphics._fpsCounter.duration || 0; if (drew) { drew = false; pics++; } }
        const queries = clock._count - count0;
        return { setting, pieces: on, pictures: +(pics / ((now - t0) / 1000)).toFixed(1), mainMs: pics ? +(work / pics).toFixed(2) : null, cardMs: !clock._failed && queries >= 8 && pics ? +((clock._sum - sum0) / queries * n / pics).toFixed(2) : null,
            drawsPerPicture: pics ? Math.round(draws / pics) : null, trisPerPicture: pics ? Math.round(tris / pics) : null };
    };
    const turns = []; let error = null;
    try { for (let round = 0; round < args.rounds; round++) for (const setting of args.settings) for (const on of [true, false]) turns.push(await turn(setting, on)); }
    catch (e) { error = String(e && e.stack || e); }
    finally { use(false); for (const c of cut) for (const piece of c.pieces) { c.object.remove(piece); piece.geometry.dispose(); } ConfigManager.graphicsQuality = was.setting; Q.tickBegin = was.tickBegin; r.render = was.render; r.renderBufferDirect = was.direct; }
    const median = (setting, on, k) => { const v = turns.filter(t => t.setting === setting && t.pieces === on).map(t => t[k]).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const summary = []; for (const setting of args.settings) for (const on of [true, false]) { const row = { setting, pieces: on }; for (const k of ["mainMs", "cardMs", "pictures", "drawsPerPicture", "trisPerPicture"]) row[k] = median(setting, on, k); summary.push(row); }
    return { error, map: $gameMap.mapId(), cut: cut.map(c => ({ triangles: c.triangles, pieces: c.pieces.length, layers: c.layers })), buildMs: Math.round(buildMs), summary, turns };
})()
