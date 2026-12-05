(async () => {
    // What each large part of the 3D scene costs a frame: timed turns with one part taken out of the scene, the whole
    // scene between them. Taking a part out removes its draws, its shadows and its share of the scene walk; the game's
    // own updates of it still run. Auto's levels are held for the turns.
    const SPAN = 3000, SETTLE = 800;
    const Q = Reactor3D.Quality, levels = () => (Q.enabled === false ? "fixed" : Q.setting()) + ":g" + Q.g + "c" + Q.c;
    const scene = Reactor3D.viewport().scene(), r = Reactor3D.viewport()._renderer, direct = r.renderBufferDirect;
    const find = path => { let at = scene; for (const name of path.split(" > ")) { at = at && at.children.find(c => c.name === name || (name.endsWith("*") && String(c.name).startsWith(name.slice(0, -1)))); } return at || null; };
    const targets = ["character-models", "pieces", "pieces > foliage", "neighbor:*"].map(path => ({ path, object: find(path) })).filter(t => t.object);
    const order = ["all"]; for (let round = 0; round < 3; round++) for (const t of targets) { order.push(t.path); order.push("all"); }
    let out = null;
    const take = path => { if (out) { out.parent.add(out.object); out = null; } if (path === "all") return; const t = targets.find(x => x.path === path); out = { object: t.object, parent: t.object.parent }; out.parent.remove(t.object); };
    const turn = path => new Promise(res => {
        take(path);
        let d = 0, tris = 0; r.renderBufferDirect = function(camera, sc, geometry) { d++; return direct.apply(this, arguments); };
        let world = 0; const render0 = r.render, main = Reactor3D.viewport().scene(); r.render = function(sc, cam) { if (sc === main && cam.isPerspectiveCamera) world++; return render0.apply(this, arguments); };
        let n = 0, t0 = 0, last = 0, work = 0, gpu = 0; const gaps = [];
        const tick = () => { const now = performance.now(); if (!t0) t0 = now;
            if (now - t0 > SETTLE) { if (last) { n++; gaps.push(now - last); work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; gpu += Q.GpuClock.recent || 0; } else { d = 0; world = 0; } last = now; }
            if (now - t0 < SETTLE + SPAN) requestAnimationFrame(tick);
            else { r.renderBufferDirect = direct; r.render = render0; gaps.sort((a, b) => a - b);
                res({ out: path, frames: n, worldPerTick: +(world / Math.max(1, n)).toFixed(2), ms: +(SPAN / Math.max(1, n)).toFixed(2), workMs: +(work / Math.max(1, n)).toFixed(2), gpuMs: +(gpu / Math.max(1, n)).toFixed(2), p95: +(gaps[Math.floor(gaps.length * 0.95)] || 0).toFixed(1), draws: Math.round(d / Math.max(1, n)), levels: levels() }); } };
        requestAnimationFrame(tick);
    });
    const rows = []; let error = null;
    const judge = Q.tickEnd; Q.tickEnd = function() { this.GpuClock.end(); };
    try { for (const path of order) rows.push(await turn(path)); } catch (e) { error = String(e && e.stack || e); } finally { take("all"); r.renderBufferDirect = direct; Q.tickEnd = judge; }
    const mean = (path, k) => { const v = rows.filter(x => x.out === path).map(x => x[k]).sort((a, b) => a - b); return v.length ? +v[Math.floor(v.length / 2)].toFixed(2) : null; };
    const summary = ["all", ...targets.map(t => t.path)].map(path => ({ out: path, workMs: mean(path, "workMs"), gpuMs: mean(path, "gpuMs"), ms: mean(path, "ms"), draws: mean(path, "draws"), worldPerTick: mean(path, "worldPerTick") }));
    const sizes = targets.map(t => { let n = 0, m = 0; t.object.traverse(o => { n++; if (o.isMesh) m++; }); return { part: t.path, objects: n, meshes: m }; });
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), levels: levels(), vsync: Graphics.FrameLimit.vsync(), error, sizes, summary, rows: rows.map(x => [x.out, x.workMs, x.gpuMs, x.ms, x.draws, x.worldPerTick].join(" | ")) } };
})()
