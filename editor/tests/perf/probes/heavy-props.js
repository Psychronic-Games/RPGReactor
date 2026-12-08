(async () => {
    // What the placed models draw at a fixed quality: per model and pass, the draws, the triangles drawn and the
    // vertices their buffers hold, which geometry each draw used (the whole mesh, a distance level on the shared
    // buffers, a level on buffers of its own), and why a mesh has no levels. Then the props in and out by turns:
    // the card's and the main thread's ms a picture.
    const args = Object.assign({ setting: "low", seconds: 4, rounds: 3 }, globalThis.__probeArgs || {});
    const Q = Reactor3D.Quality, D = Reactor3D.GeometryDetail, clock = Q.GpuClock, viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const was = { setting: ConfigManager.graphicsQuality, tickBegin: Q.tickBegin, render: r.render, direct: r.renderBufferDirect };
    Q.tickBegin = function(now) { was.tickBegin.call(this, now); if (this.gpuClock) this.GpuClock.begin(); };
    ConfigManager.graphicsQuality = args.setting;
    await wait(5000);
    const mapScene = SceneManager._scene._spriteset._reactor3d.scene, base = Reactor3D.PROP_EVENT_BASE || 10000;
    const roots = new Map(), props = [];
    for (const holder of mapScene._modelInstances.values()) { if (!holder.object) continue; const c = holder.character, prop = !!(c && c._eventId >= base);
        roots.set(holder.object, (prop ? "prop " : "body ") + String(holder.spec).split("/").pop().replace(/\.glb.*$/, "").slice(0, 34)); if (prop) props.push(holder.object); }
    const whose = new WeakMap();
    const owner = o => { let v = whose.get(o); if (v === undefined) { v = "map"; for (let p = o; p; p = p.parent) { const name = roots.get(p); if (name) { v = name; break; } } whose.set(o, v); } return v; };
    const key = rt => rt ? (/shadow/i.test(rt.texture && rt.texture.name || "") ? "shadow" : rt.width + "x" + rt.height) : "screen";
    const tally = new Map(); let pictures = 0, drew = false;
    r.render = function(sc, cam) { if (sc === scene && cam && cam.isPerspectiveCamera) drew = true; return was.render.apply(this, arguments); };
    r.renderBufferDirect = function(cam, sc, geometry, material, object) {
        const all = geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0), range = geometry.drawRange;
        const tris = Math.max(0, Math.min(all - (range.start || 0), Number.isFinite(range.count) ? range.count : all)) / 3 * (object.isInstancedMesh ? object.count : 1);
        const kind = geometry === object.geometry ? "whole" : geometry.userData && geometry.userData.rrCompact ? "level, own buffers" : geometry.userData && geometry.userData.rrWholeOrder ? "whole, cache order" : "level, shared buffers";
        const k = owner(object) + " | " + key(r.getRenderTarget()) + " | " + kind, row = tally.get(k) || { what: k, draws: 0, tris: 0, vertices: 0 };
        row.draws++; row.tris += tris; row.vertices += geometry.attributes.position ? geometry.attributes.position.count : 0; tally.set(k, row);
        return was.direct.apply(this, arguments);
    };
    for (let i = 0; i < 180; i++) { await frame(); if (drew) { drew = false; pictures++; } }
    r.renderBufferDirect = was.direct;
    const drawn = [...tally.values()].map(t => ({ what: t.what, drawsPerPicture: +(t.draws / pictures).toFixed(1), trisPerPicture: Math.round(t.tris / pictures), verticesPerPicture: Math.round(t.vertices / pictures) })).sort((a, b) => b.verticesPerPicture - a.verticesPerPicture);
    const totals = { pictures, tris: Math.round([...tally.values()].reduce((a, t) => a + t.tris, 0) / pictures), propTris: Math.round([...tally.values()].filter(t => t.what.startsWith("prop ")).reduce((a, t) => a + t.tris, 0) / pictures),
        vertices: Math.round([...tally.values()].reduce((a, t) => a + t.vertices, 0) / pictures), propVertices: Math.round([...tally.values()].filter(t => t.what.startsWith("prop ")).reduce((a, t) => a + t.vertices, 0) / pictures) };
    // Each prop mesh: its size, its levels, or what keeps it out of them.
    const meshes = [], seen = new Set();
    for (const root of props) root.traverse(o => {
        if (!o.isMesh || seen.has(o.geometry)) return; seen.add(o.geometry);
        const g = o.geometry, m = o.material, tris = g.index ? g.index.count / 3 : (g.attributes.position ? g.attributes.position.count / 3 : 0);
        const why = [];
        if (!g.index) why.push("no index"); else if (g.index.count < D.MIN_INDICES) why.push("under " + D.MIN_INDICES + " indices");
        if (g.groups.length) why.push(g.groups.length + " groups"); if (Array.isArray(m)) why.push("several materials");
        if (m && !Array.isArray(m)) { if (!m.isMeshBasicMaterial) why.push(m.type); if (!m.__reactorModel) why.push("not a model material"); if (m.transparent) why.push("blended"); if (m.alphaTest) why.push("cut-out"); if (m.envMap) why.push("envMap"); if (m.__reactorBillboard) why.push("billboard"); }
        if (g.attributes.position && g.attributes.position.isInterleavedBufferAttribute) why.push("interleaved"); if (g.attributes.position && !(g.attributes.position.array instanceof Float32Array)) why.push("positions not float32");
        for (const k in g.morphAttributes) if (g.morphAttributes[k] && g.morphAttributes[k].length) why.push("shape keys");
        for (const k in g.attributes) if (!D.detailAttribute(k, false)) why.push("attribute " + k);
        const state = D._states.get(g);
        meshes.push({ model: roots.get(root), mesh: (o.name || "").slice(0, 24), tris: Math.round(tris), vertices: g.attributes.position ? g.attributes.position.count : 0, eligible: D.eligible(o), keptOut: why.join(", ") || null, castShadow: o.castShadow,
            levels: state ? state.levels.map(l => (l.whole ? "whole " : "") + Math.round(l.geometry.index.count / 3) + (l.loose ? " loose" : "") + (l.compact ? " own" : "")).join(" / ") : null });
    });
    meshes.sort((a, b) => b.tris - a.tris);
    // The props in and out by turns.
    const turn = async on => {
        for (const o of props) { if (on) { if (o.__was && !o.parent) o.__was.add(o); } else if (o.parent) { o.__was = o.parent; o.parent.remove(o); } }
        await wait(800);
        let n = 0, p = 0, work = 0; const sum0 = clock._sum, count0 = clock._count, t0 = performance.now(); drew = false; let now = t0;
        while (now - t0 < args.seconds * 1000) { await frame(); now = performance.now(); n++; work += Graphics._fpsCounter.duration || 0; if (drew) { drew = false; p++; } }
        const queries = clock._count - count0;
        return { props: on ? "in" : "out", pictures: +(p / ((now - t0) / 1000)).toFixed(1), mainMs: p ? +(work / p).toFixed(2) : null, cardMs: !clock._failed && queries >= 8 && p ? +((clock._sum - sum0) / queries * n / p).toFixed(2) : null };
    };
    const turns = []; let error = null;
    try { for (let i = 0; i < args.rounds * 2; i++) turns.push(await turn(i % 2 === 0)); } catch (e) { error = String(e && e.stack || e); }
    finally { for (const o of props) if (o.__was && !o.parent) o.__was.add(o); ConfigManager.graphicsQuality = was.setting; Q.tickBegin = was.tickBegin; r.render = was.render; r.renderBufferDirect = was.direct; }
    const median = (on, k) => { const v = turns.filter(t => t.props === on).map(t => t[k]).filter(Number.isFinite).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    return { error, revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), setting: args.setting, levels: "g" + Q.g + "c" + Q.c, scale: +Q.viewScale().toFixed(2), detail: Q.detail(), shadows: Q.shadowMode ? Q.shadowMode() : null,
        totals, drawn: drawn.slice(0, 24), meshes: meshes.slice(0, 20),
        propsInOut: { in: { mainMs: median("in", "mainMs"), cardMs: median("in", "cardMs"), pictures: median("in", "pictures") }, out: { mainMs: median("out", "mainMs"), cardMs: median("out", "cardMs"), pictures: median("out", "pictures") } }, turns };
})()
