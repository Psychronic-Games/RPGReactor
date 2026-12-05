(async () => {
    // What is drawn into the shadow atlas at a fixed quality: per mesh, the draws and triangles a picture, whose it
    // is, whether it is a merged stand-in, and whether it has distance levels. Then the list of stand-ins.
    const args = Object.assign({ setting: "medium" }, globalThis.__probeArgs || {});
    const Q = Reactor3D.Quality, D = Reactor3D.GeometryDetail, viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const was = { setting: ConfigManager.graphicsQuality, render: r.render, direct: r.renderBufferDirect };
    ConfigManager.graphicsQuality = args.setting;
    { const until = performance.now() + 5000; while (performance.now() < until) await frame(); }
    const mapScene = SceneManager._scene._spriteset._reactor3d.scene, base = Reactor3D.PROP_EVENT_BASE || 10000, roots = new Map();
    for (const holder of mapScene._modelInstances.values()) { if (!holder.object) continue; const c = holder.character;
        roots.set(holder.object, (c && c._eventId >= base ? "prop " : c === $gamePlayer ? "player " : Reactor3D.partyCharacter(c) ? "follower " : "npc ") + String(holder.spec).split("/").pop().replace(/\.glb.*$/, "").slice(0, 30)); }
    const nameOf = o => { const forRoot = o.userData && o.userData.rrStandInFor; if (forRoot) return "STAND-IN for " + (roots.get(forRoot) || forRoot.name || "?"); for (let p = o; p; p = p.parent) { const n = roots.get(p); if (n) return n; if (p.parent === scene) return "map: " + (p.name || p.type); } return "?"; };
    const tally = new Map(); let pictures = 0, drew = false, shadowRenders = 0;
    r.render = function(sc, cam) { if (sc === scene && cam && cam.isPerspectiveCamera) drew = true; const rt = r.getRenderTarget(); if (rt && /shadow/i.test(rt.texture && rt.texture.name || "")) shadowRenders++; return was.render.apply(this, arguments); };
    r.renderBufferDirect = function(cam, sc, geometry, material, object) {
        const rt = r.getRenderTarget();
        if (rt && /shadow/i.test(rt.texture && rt.texture.name || "")) {
            const all = geometry.index ? geometry.index.count : (geometry.attributes.position ? geometry.attributes.position.count : 0), range = geometry.drawRange;
            let tris = Math.max(0, Math.min(all - (range.start || 0), Number.isFinite(range.count) ? range.count : all)) / 3;
            // A crowd pool's draw is replaced by its ranges (Reactor3D.CasterCrowd, pending by now): those are what is drawn, not the pool's whole room.
            const pending = Reactor3D.CasterCrowd && Reactor3D.CasterCrowd._pending;
            if (object.name === "caster-crowd" && pending) { tris = 0; for (let i = 0; i < pending.n; i++) tris += pending.counts[i] / 3; }
            let row = tally.get(object); if (!row) tally.set(object, row = { object, draws: 0, tris: 0 });
            row.draws++; row.tris += tris;
        }
        return was.direct.apply(this, arguments);
    };
    for (let i = 0; i < 240; i++) { await frame(); if (drew) { drew = false; pictures++; } }
    r.render = was.render; r.renderBufferDirect = was.direct; ConfigManager.graphicsQuality = was.setting;
    const rows = [...tally.values()].map(t => { const o = t.object, g = o.geometry, state = D._states.get(g), whole = g.index ? g.index.count / 3 : g.attributes.position.count / 3;
        return { whose: nameOf(o), skinned: !!o.isSkinnedMesh, drawsPerPicture: +(t.draws / pictures).toFixed(2), trisEachDraw: Math.round(t.tris / t.draws), trisPerPicture: Math.round(t.tris / pictures), meshTriangles: Math.round(whole),
            levels: state ? state.levels.length : 0, simplified: !!(state && D.simplified(state)), eligible: D.eligible(o) }; }).sort((a, b) => b.trisPerPicture - a.trisPerPicture);
    const group = scene.userData.rrCasterStandIns, standIns = group ? group.children.map(m => ({ whose: nameOf(m), skinned: !!m.isSkinnedMesh, triangles: Math.round((m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3) })) : [];
    const S = Reactor3D.Shadows || {};
    return { map: $gameMap.mapId(), setting: args.setting, levels: "g" + Q.g + "c" + Q.c, shadowMode: Q.shadowMode ? Q.shadowMode() : null, pictures, shadowRendersPerPicture: +(shadowRenders / pictures).toFixed(2),
        trisPerPicture: rows.reduce((a, x) => a + x.trisPerPicture, 0), rows: rows.slice(0, 16), standIns };
})()
