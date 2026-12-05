(async () => {
    // What about the party's followers costs the graphics card: timed turns with the followers out, drawn with a plain
    // unlit material, without their blended (soft) parts, casting no shadow; the whole scene between. Each row gives the
    // world pictures drawn a second (not every refresh draws one) and the card's ms for a picture.
    const SPAN = 3000, SETTLE = 800;
    const Q = Reactor3D.Quality, levels = () => Q.setting() + ":g" + Q.g + "c" + Q.c;
    const viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer, render0 = r.render;
    const mapScene = SceneManager._scene._spriteset._reactor3d.scene;
    const followers = [];
    for (const holder of mapScene._modelInstances.values()) { const c = holder.character; if (holder.object && c !== $gamePlayer && Reactor3D.partyCharacter(c) && !(c._eventId >= (Reactor3D.PROP_EVENT_BASE || 10000))) followers.push(holder.object); }
    const meshes = []; for (const o of followers) o.traverse(x => { if (x.isMesh) meshes.push(x); });
    const kinds = {}; for (const m of meshes) for (const mat of [].concat(m.material)) { const k = mat.type + (mat.transparent ? " blended" : "") + (mat.alphaTest > 0 ? " cutout" : "") + (mat.side === 2 ? " two-sided" : ""); kinds[k] = (kinds[k] || 0) + 1; }
    const skeletons = new Set(); for (const m of meshes) if (m.isSkinnedMesh && m.skeleton) skeletons.add(m.skeleton);
    const variants = {
        "all": () => () => {},
        "followers out": () => { const undo = []; for (const o of followers) if (o.parent) { undo.push([o.parent, o]); o.parent.remove(o); } return () => { for (const [p, o] of undo) p.add(o); }; },
        "followers hidden (still walked)": () => { const undo = followers.filter(o => o.visible); for (const o of undo) o.visible = false; return () => { for (const o of undo) o.visible = true; }; },
        "followers bones not updated": () => { const undo = []; for (const sk of skeletons) { undo.push([sk, Object.prototype.hasOwnProperty.call(sk, "update") ? sk.update : null]); sk.update = function() {}; } return () => { for (const [sk, f] of undo) { if (f) sk.update = f; else delete sk.update; } }; },
        "followers motion not sampled": () => { const due = Reactor3D.animationDue; Reactor3D.animationDue = function(holder, character, object, camera) { if (followers.includes(object)) { holder.sampled = false; holder.poseHeld = true; holder.blendPose = false; return false; } return due.apply(this, arguments); }; return () => { Reactor3D.animationDue = due; }; }
    };
    const order = ["all"]; for (let round = 0; round < 3; round++) for (const name of Object.keys(variants)) if (name !== "all") { order.push(name); order.push("all"); }
    const turn = name => new Promise(res => {
        const undo = variants[name]();
        let world = 0; r.render = function(sc, cam) { if (sc === scene && cam.isPerspectiveCamera) world++; return render0.apply(this, arguments); };
        let n = 0, t0 = 0, last = 0, first = 0, work = 0, gpu = 0;
        const tick = () => { const now = performance.now(); if (!t0) t0 = now;
            if (now - t0 > SETTLE) { if (last) { n++; work += Graphics._fpsCounter.duration || 0; gpu += Q.GpuClock.recent || 0; } else { world = 0; first = now; } last = now; }
            if (now - t0 < SETTLE + SPAN) requestAnimationFrame(tick);
            else { r.render = render0; undo(); const seconds = (last - first) / 1000;
                res({ variant: name, refreshes: +(n / seconds).toFixed(1), pictures: +(world / seconds).toFixed(1), cardMs: +(gpu / Math.max(1, n)).toFixed(2), workMsPerRefresh: +(work / Math.max(1, n)).toFixed(2), workMsPerPicture: +(work / Math.max(1, world)).toFixed(2), levels: levels() }); } };
        requestAnimationFrame(tick);
    });
    const rows = []; let error = null;
    const judge = Q.tickEnd; Q.tickEnd = function() { this.GpuClock.end(); };
    try { for (const name of order) rows.push(await turn(name)); } catch (e) { error = String(e && e.stack || e); } finally { r.render = render0; Q.tickEnd = judge; }
    const median = (name, k) => { const v = rows.filter(x => x.variant === name).map(x => x[k]).sort((a, b) => a - b); return v.length ? v[Math.floor(v.length / 2)] : null; };
    const summary = Object.keys(variants).map(name => ({ variant: name, pictures: median(name, "pictures"), refreshes: median(name, "refreshes"), cardMs: median(name, "cardMs"), workMsPerPicture: median(name, "workMsPerPicture"), workMsPerRefresh: median(name, "workMsPerRefresh") }));
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), levels: levels(), vsync: Graphics.FrameLimit.vsync(), error, followers: followers.length, followerMeshes: meshes.length, skeletons: skeletons.size, materialKinds: kinds,
        summary, rows: rows.map(x => [x.variant, x.pictures, x.refreshes, x.cardMs, x.workMsPerRefresh].join(" | ")) } };
})()
