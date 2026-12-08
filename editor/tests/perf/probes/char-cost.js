(async () => {
    // What the character models' cost is made of: a census of the bodies, a frame's draws and triangles split by
    // characters / the rest and by shadow / colour, then timed turns with one thing changed and the whole scene between.
    const SPAN = 3000, SETTLE = 800;
    const Q = Reactor3D.Quality, levels = () => (Q.enabled === false ? "fixed" : Q.setting()) + ":g" + Q.g + "c" + Q.c;
    const viewport = Reactor3D.viewport(), scene = viewport.scene(), camera = viewport.camera(), r = viewport._renderer, direct = r.renderBufferDirect;
    const mapScene = SceneManager._scene._spriteset._reactor3d.scene, group = scene.children.find(c => c.name === "character-models");
    const base = Reactor3D.PROP_EVENT_BASE || 10000;
    const bodies = [];
    for (const holder of mapScene._modelInstances.values()) {
        const o = holder.object, c = holder.character; if (!o) continue;
        let meshes = 0, skinned = 0, tris = 0, shown = 0, casting = 0, nodes = 0; const skeletons = new Set();
        o.traverse(x => { nodes++; if (!x.isMesh) return; meshes++; if (x.layers.test(camera.layers) && x.visible) shown++; if (x.castShadow) casting++;
            if (x.isSkinnedMesh) { skinned++; if (x.skeleton) skeletons.add(x.skeleton); }
            const g = x.geometry; tris += g ? (g.index ? g.index.count : (g.attributes.position ? g.attributes.position.count : 0)) / 3 : 0; });
        let bones = 0; for (const s of skeletons) bones += s.bones.length;
        const span = Reactor3D.instanceSpan ? Reactor3D.instanceSpan(o) : 2;
        const d = o.position.distanceTo(camera.position), share = span / (2 * d * Math.tan((camera.fov || 50) * Math.PI / 360));
        const kind = c && c._eventId >= base ? "prop" : Reactor3D.partyCharacter && Reactor3D.partyCharacter(c) ? "party" : "npc";
        bodies.push({ holder, o, kind, inView: !!Reactor3D.inAnimationView(o, span, camera), share: +share.toFixed(3), nodes, meshes, shown, skinned, bones, tris: Math.round(tris), casting,
            held: !!holder.matricesHeld, poseHeld: !!holder.poseHeld, blend: holder.blendPose !== false, inScene: !!o.parent, visible: o.visible });
    }
    const sum = (list, k) => list.reduce((a, b) => a + b[k], 0);
    const groupOf = b => b.kind === "prop" ? "props" : b.kind === "party" ? "party" : b.inView ? "npcs in view" : "npcs out of view";
    const groups = {}; for (const b of bodies) (groups[groupOf(b)] || (groups[groupOf(b)] = [])).push(b);
    const census = Object.entries(groups).map(([name, list]) => ({ group: name, bodies: list.length, nodes: sum(list, "nodes"), meshes: sum(list, "meshes"), meshesShown: sum(list, "shown"), skinnedMeshes: sum(list, "skinned"), bones: sum(list, "bones"),
        triangles: sum(list, "tris"), casting: sum(list, "casting"), matricesHeld: list.filter(b => b.held).length, poseHeld: list.filter(b => b.poseHeld).length, blending: list.filter(b => b.blend).length,
        over5pc: list.filter(b => b.share >= 0.05).length, over20pc: list.filter(b => b.share >= 0.2).length }));

    // Draws and triangles of a frame, by whose and by pass.
    const charRoots = new Set(bodies.map(b => b.o)), whose = new WeakMap();
    const isChar = o => { let v = whose.get(o); if (v === undefined) { v = false; for (let p = o; p; p = p.parent) if (charRoots.has(p)) { v = true; break; } whose.set(o, v); } return v; };
    const counts = () => ({ charColourDraws: 0, charColourTris: 0, charShadowDraws: 0, charShadowTris: 0, restColourDraws: 0, restColourTris: 0, restShadowDraws: 0, restShadowTris: 0 });
    let tally = counts();
    const counting = function(cam, sc, geometry, material, object) {
        const range = geometry.drawRange, all = geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0);
        const n = Math.max(0, Math.min(all - (range.start || 0), Number.isFinite(range.count) ? range.count : all)) / 3 * (object.isInstancedMesh ? object.count : 1);
        const shadow = material.isMeshDepthMaterial || material.isMeshDistanceMaterial || /depth|shadow/i.test(material.name || "") || /depth|shadow/i.test(material.type || "");
        const k = (isChar(object) ? "char" : "rest") + (shadow ? "Shadow" : "Colour");
        tally[k + "Draws"]++; tally[k + "Tris"] += n;
        return direct.apply(this, arguments);
    };
    const frame = () => new Promise(res => requestAnimationFrame(res));

    const targets = new Map();
    r.renderBufferDirect = function(cam, sc, geometry, material, object) {
        const rt = r.getRenderTarget(), key = rt ? (rt.texture && rt.texture.name ? rt.texture.name : "") + rt.width + "x" + rt.height + (rt.depthTexture ? " depth" : "") : "screen";
        const range = geometry.drawRange, all = geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0);
        const n = Math.max(0, Math.min(all - (range.start || 0), Number.isFinite(range.count) ? range.count : all)) / 3 * (object.isInstancedMesh ? object.count : 1);
        const row = targets.get(key) || { target: key, charDraws: 0, charTris: 0, restDraws: 0, restTris: 0, materials: new Set() };
        if (isChar(object)) { row.charDraws++; row.charTris += n; } else { row.restDraws++; row.restTris += n; }
        if (row.materials.size < 4) row.materials.add(material.type); targets.set(key, row);
        return direct.apply(this, arguments);
    };
    const FRAMES = 120; for (let i = 0; i < FRAMES; i++) await frame(); r.renderBufferDirect = direct;
    const passes = [...targets.values()].map(t => ({ target: t.target, charDraws: +(t.charDraws / FRAMES).toFixed(1), charTris: Math.round(t.charTris / FRAMES), restDraws: +(t.restDraws / FRAMES).toFixed(1), restTris: Math.round(t.restTris / FRAMES), materials: [...t.materials].join(",") }));
    const partyList = (groups["party"] || []).map(b => ({ player: b.holder.character === $gamePlayer, share: b.share, meshes: b.meshes, skinned: b.skinned, bones: b.bones, tris: b.tris }));
    const P = typeof Graphics !== "undefined" ? Graphics.FramePacing : null, D = Reactor3D.GeometryDetail;
    const outOf = list => { const undo = []; for (const b of list) if (b.o.parent) { undo.push([b.o.parent, b.o]); b.o.parent.remove(b.o); } return () => { for (const [p, o] of undo) p.add(o); }; };
    const variants = {
        "all": () => () => {},
        "party out": () => outOf(groups["party"] || []),
        "followers out": () => outOf((groups["party"] || []).filter(b => b.holder.character !== $gamePlayer)),
        "distance levels off": () => { const was = D.enabled; D.enabled = false; return () => { D.enabled = was; }; },
        "levels three times coarser": () => { const was = D.pixelError; D.pixelError = was * 3; return () => { D.pixelError = was; }; }
    };
    const order = ["all"]; for (let round = 0; round < 3; round++) for (const name of Object.keys(variants)) if (name !== "all") { order.push(name); order.push("all"); }
    const turn = name => new Promise(res => {
        const undo = variants[name]();
        tally = counts(); r.renderBufferDirect = counting;
        let world = 0; const render0 = r.render, main = Reactor3D.viewport().scene(); r.render = function(sc, cam) { if (sc === main && cam.isPerspectiveCamera) world++; return render0.apply(this, arguments); };
        let n = 0, t0 = 0, last = 0, work = 0, gpu = 0; const gaps = [];
        const tick = () => { const now = performance.now(); if (!t0) t0 = now;
            if (now - t0 > SETTLE) { if (last) { n++; gaps.push(now - last); work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; gpu += Q.GpuClock.recent || 0; } else { tally = counts(); world = 0; } last = now; }
            if (now - t0 < SETTLE + SPAN) requestAnimationFrame(tick);
            else { r.renderBufferDirect = direct; r.render = render0; undo(); gaps.sort((a, b) => a - b); const per = {}; for (const k in tally) per[k] = Math.round(tally[k] / Math.max(1, n));
                res(Object.assign({ variant: name, frames: n, worldPerTick: +(world / Math.max(1, n)).toFixed(2), ms: +(SPAN / Math.max(1, n)).toFixed(2), workMs: +(work / Math.max(1, n)).toFixed(2), gpuMs: +(gpu / Math.max(1, n)).toFixed(2), p95: +(gaps[Math.floor(gaps.length * 0.95)] || 0).toFixed(1), levels: levels() }, per)); } };
        requestAnimationFrame(tick);
    });
    const rows = []; let error = null;
    const judge = Q.tickEnd; Q.tickEnd = function() { this.GpuClock.end(); };
    try { for (const name of order) rows.push(await turn(name)); } catch (e) { error = String(e && e.stack || e); } finally { r.renderBufferDirect = direct; Q.tickEnd = judge; }
    const mean = (name, k) => { const v = rows.filter(x => x.variant === name).map(x => x[k]).sort((a, b) => a - b); return v.length ? +v[Math.floor(v.length / 2)].toFixed(2) : null; };
    const keys = ["workMs", "gpuMs", "ms", "worldPerTick", "charColourDraws", "charColourTris", "charShadowDraws", "charShadowTris", "restColourDraws", "restColourTris", "restShadowDraws", "restShadowTris"];
    const summary = Object.keys(variants).map(name => { const row = { variant: name }; for (const k of keys) row[k] = mean(name, k); return row; });
    const spread = (() => { const v = rows.filter(x => x.variant === "all"); return { workMs: [Math.min(...v.map(x => x.workMs)), Math.max(...v.map(x => x.workMs))], gpuMs: [Math.min(...v.map(x => x.gpuMs)), Math.max(...v.map(x => x.gpuMs))] }; })();
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), levels: levels(), vsync: Graphics.FrameLimit.vsync(), pacing: P ? { enabled: P.enabled, active: !!P._active } : null,
        error, census, partyList, passes, spreadOfAll: spread, summary, rows: rows.map(x => [x.variant, x.workMs, x.gpuMs, x.ms, x.worldPerTick, x.charColourTris].join(" | ")) } };
})()
