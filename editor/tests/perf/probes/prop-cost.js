(async () => {
    // docs/perf-round2/prop-batching.md: the census, then timed turns with the props in the scene and taken out, then put back.
    const TURNS = [true, false, true, false, true, false, true, false], SPAN = 4000, SETTLE = 800;
    const Q = Reactor3D.Quality, levels = () => (Q.enabled === false ? "fixed" : Q.setting()) + ":g" + Q.g + "c" + Q.c;
    const base = Reactor3D.PROP_EVENT_BASE || 10000, props = [], others = [];
    for (const event of $gameMap.events()) { const holder = event && Reactor3D.modelHolderFor(event); if (!holder || !holder.object) continue; (event._eventId >= base ? props : others).push(holder); }
    const byModel = new Map(); let meshes = 0, tris = 0, skinned = 0, objects = 0, still = 0;
    for (const h of props) {
        let m = 0, t = 0, sk = false, n = 0;
        h.object.traverse(o => { n++; if (o.isMesh) { m++; const g = o.geometry; t += g ? (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3 : 0; if (o.isSkinnedMesh) sk = true; } });
        meshes += m; tris += t; objects += n; if (sk) skinned++; else still++;
        const row = byModel.get(h.spec) || { copies: 0, meshes: m, tris: Math.round(t), skinned: sk }; row.copies++; byModel.set(h.spec, row);
    }
    const scene = Reactor3D.viewport().scene();
    let sceneObjects = 0, sceneMeshes = 0, visibleMeshes = 0; scene.traverse(o => { sceneObjects++; if (o.isMesh) sceneMeshes++; });
    scene.traverseVisible(o => { if (o.isMesh) visibleMeshes++; });
    // What the scene is made of: each child and grandchild of the scene with the objects under it.
    const count = o => { let n = 0, m = 0; o.traverse(x => { n++; if (x.isMesh) m++; }); return [n, m]; };
    const parts = [];
    for (const child of scene.children) { const [n, m] = count(child); parts.push({ part: child.name || child.type, objects: n, meshes: m, children: child.children.length });
        if (n > 150) for (const g of child.children) { const [gn, gm] = count(g); if (gn > 40) parts.push({ part: (child.name || child.type) + " > " + (g.name || g.type), objects: gn, meshes: gm, children: g.children.length }); } }
    parts.sort((a, b) => b.objects - a.objects);
    const r = Reactor3D.viewport()._renderer, direct = r.renderBufferDirect;
    const set = new Set(props.map(h => h.object));
    const isProp = o => { for (let p = o; p; p = p.parent) if (set.has(p)) return true; return false; };
    const frame = () => new Promise(res => requestAnimationFrame(res));
    let draws = 0, propDraws = 0;
    r.renderBufferDirect = function(camera, sc, geometry, material, object) { draws++; if (isProp(object)) propDraws++; return direct.apply(this, arguments); };
    await frame(); draws = 0; propDraws = 0; await frame(); r.renderBufferDirect = direct;
    const models = [...byModel].map(([k, v]) => Object.assign({ model: String(k).split("/").pop().slice(0, 40) }, v)).sort((a, b) => b.copies * b.meshes - a.copies * a.meshes);
    let batched = 0; for (const m of models) batched += m.skinned ? m.copies * m.meshes : m.meshes;
    const census = { props: props.length, still, skinned, otherModels: others.length, distinctModels: byModel.size, propMeshes: meshes, propObjects: objects, sceneObjects, sceneMeshes, visibleMeshes,
        propTriangles: Math.round(tris), drawsThisFrame: draws, propDrawsThisFrame: propDraws, propMeshesIfBatched: batched, top: models.slice(0, 8), parts: parts.slice(0, 16) };

    const put = on => { for (const h of props) { const o = h.object; if (on) { if (o.__was && !o.parent) o.__was.add(o); } else if (o.parent) { o.__was = o.parent; o.parent.remove(o); } } };
    const turn = on => new Promise(res => {
        put(on);
        let d = 0; r.renderBufferDirect = function() { d++; return direct.apply(this, arguments); };
        let n = 0, t0 = 0, last = 0, worst = 0, work = 0, gpu = 0, gaps = [];
        const tick = () => { const now = performance.now(); if (!t0) t0 = now;
            if (now - t0 > SETTLE) { if (last) { n++; gaps.push(now - last); worst = Math.max(worst, now - last); work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; gpu += Q.GpuClock.recent || 0; } else d = 0; last = now; }
            if (now - t0 < SETTLE + SPAN) requestAnimationFrame(tick);
            else { r.renderBufferDirect = direct; gaps.sort((a, b) => a - b);
                res({ props: on ? "in" : "out", frames: n, ms: +(SPAN / Math.max(1, n)).toFixed(2), workMs: +(work / Math.max(1, n)).toFixed(2), gpuMs: +(gpu / Math.max(1, n)).toFixed(2), fps: Math.round(n * 1000 / SPAN),
                    p95: +(gaps[Math.floor(gaps.length * 0.95)] || 0).toFixed(1), worst: +worst.toFixed(1), drawsPerFrame: Math.round(d / Math.max(1, n)), levels: levels() }); } };
        requestAnimationFrame(tick);
    });
    const rows = [];
    // Auto's levels are held where it had them for the turns (it judges nothing meanwhile): turns on different levels do not compare.
    const judge = Q.tickEnd; Q.tickEnd = function() { this.GpuClock.end(); };
    try { for (const on of TURNS) rows.push(await turn(on)); } finally { put(true); r.renderBufferDirect = direct; Q.tickEnd = judge; }
    const mean = (on, k) => { const v = rows.filter(x => x.props === on).map(x => x[k]); return +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2); };
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], gpu: Graphics.gpuDescription, tier: Graphics.gpuTier,
        backend: Graphics.graphicsBackendName(), canvas: [Graphics._canvas.width, Graphics._canvas.height], vsync: Graphics.FrameLimit.vsync(), limit: Graphics.FrameLimit.rate(), levels: levels(),
        census, rows, mean: { in: { ms: mean("in", "ms"), workMs: mean("in", "workMs"), gpuMs: mean("in", "gpuMs") }, out: { ms: mean("out", "ms"), workMs: mean("out", "workMs"), gpuMs: mean("out", "gpuMs") } } } };
})()
