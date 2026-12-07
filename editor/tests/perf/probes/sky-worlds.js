(async () => {
    // Every world drawn round the map played (the maps past its borders, the levels above and below, and theirs):
    // where each stands and how high its ground reaches, and pictures from the player looking out level four ways,
    // drawn with the game's renderer and scene through a camera of the probe's own (owner, 2026-12-06: from the Sky
    // over the Lake, ground far off, above the sky). `__probeArgs.shots`: the folder for the pictures; `rise`: tiles
    // above the player's ground to look from.
    const a = Object.assign({ shots: "", rise: 6 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    for (let i = 0; i < 240; i++) await frame();
    // `fly`: aboard the shuttle (`identity`) at this height over the ground, held there (the drive's own height).
    if (a.fly) {
        const V = ReactorVehicles, p = $gamePlayer, id = a.identity || "0:3";
        V.moveTo(id, $gameMap.mapId(), p.x + 2, p.y);
        for (let i = 0; i < 60; i++) await frame();
        const ride = V.find(id);
        // `yaw`: the way it faces, in degrees (270 west): the camera rides behind it.
        if (a.yaw != null) ride._rrYaw = a.yaw * Math.PI / 180;
        V.getOn(ride, { instant: true });
        for (let i = 0; i < 90; i++) await frame();
        // Raised a little at a time, as a climb: past the middle of the gap the shuttle goes up into the map above.
        const start = p._rrDrive ? (p._rrDrive.gm || 0) : 0, map0 = $gameMap.mapId();
        for (let i = 0; i < 300; i++) {
            const d = p._rrDrive, ready = SceneManager._scene instanceof Scene_Map && SceneManager._scene.isReady() && !p.isTransferring();
            if (d && ready && $gameMap.mapId() === map0) { const h = Math.min(a.fly, 2 + i); d.alt = start + h; d.fh = h; d.air = 1; d.vz = 0; d.v = 0; }
            await frame();
        }
        for (let i = 0; i < 400 && !(SceneManager._scene instanceof Scene_Map && SceneManager._scene.isReady() && SceneManager._scene._spriteset); i++) await frame();
        for (let i = 0; i < 240; i++) { const d = p._rrDrive; if (d) { d.vz = 0; d.v = 0; } await frame(); }
    }
    const st = SceneManager._scene._spriteset._reactor3d, main = st.scene, out = [], seen = new Set();
    const walk = (sc, where, depth) => {
        if (!sc || seen.has(sc) || depth > 5) return; seen.add(sc);
        const root = sc._scene, w = new THREE.Vector3(); if (root) root.getWorldPosition(w);
        let shown = !!root; for (let o = root; o; o = o.parent) if (!o.visible) shown = false;
        const box = root ? new THREE.Box3().setFromObject(root) : null;
        out.push(where + " at " + [w.x, w.y, w.z].map(n => n.toFixed(0)).join(",") + (box && isFinite(box.min.y) ? " y " + box.min.y.toFixed(0) + ".." + box.max.y.toFixed(0) : "") + (shown ? "" : " hidden"));
        for (const [side, b] of Object.entries(sc._neighborBodies || {})) if (b) walk(b.scene, where + ">" + side + "(map " + b.mapId + ")", depth + 1);
    };
    walk(main, "main(map " + $gameMap.mapId() + ")", 0);
    // Whatever else hangs in the scene with its own place: groups named for levels or neighbors.
    const named = [];
    main._scene.traverse(o => { if (o !== main._scene && /neighbor|level|surround|sky|cloud|far/i.test(o.name || "") && named.length < 40) {
        const w = new THREE.Vector3(); o.getWorldPosition(w); let shown = true; for (let q = o; q; q = q.parent) if (!q.visible) shown = false;
        const box = new THREE.Box3().setFromObject(o);
        named.push((o.name || o.type) + " at " + [w.x, w.y, w.z].map(n => n.toFixed(0)).join(",") + (isFinite(box.min.y) ? " y " + box.min.y.toFixed(0) + ".." + box.max.y.toFixed(0) : "") + (shown ? "" : " hidden")); } });
    // `hide`: worlds by name left out of the pictures (e.g. "level:above"), to tell which one a shape belongs to.
    const hidden = [];
    for (const name of [].concat(a.hide || [])) main._scene.traverse(o => { if (o.name === name && o.visible) { o.visible = false; hidden.push(o); } });
    // `parts`: the largest pieces of a world (by name), with how high each reaches.
    const parts = [];
    if (a.parts) main._scene.traverse(o => { if (o.name !== a.parts) return;
        for (const child of o.children) { const box = new THREE.Box3().setFromObject(child); if (!isFinite(box.min.y)) continue;
            const kids = []; child.traverse(c => { if (c.isMesh && kids.length < 400) { const b = new THREE.Box3().setFromObject(c); if (b.min.y < a.below) kids.push((c.name || c.type) + " y " + b.min.y.toFixed(0) + ".." + b.max.y.toFixed(0) + " x " + b.min.x.toFixed(0) + ".." + b.max.x.toFixed(0) + (c.visible ? "" : " hidden")); } });
            parts.push((child.name || child.type) + " y " + box.min.y.toFixed(0) + ".." + box.max.y.toFixed(0) + " | under " + a.below + ": " + kids.slice(0, 12).join("; ")); } });
    const shots = [];
    // `game`: the game's own picture, its camera turned four ways (Reactor3D.Camera.change), in place of the probe's.
    if (a.shots && a.game) {
        const fs = require("fs"), path = require("path"), C = Reactor3D.Camera, kept = Object.assign({}, C.currentState());
        shots.push("state " + JSON.stringify(kept).slice(0, 200));
        for (const [name, yaw] of [["north", 0], ["east", 90], ["south", 180], ["west", 270]]) {
            C.change(Object.assign({}, kept, { yaw, pitch: a.pitch == null ? 8 : a.pitch }, a.distance ? { distance: a.distance } : {}), 0);
            for (let i = 0; i < 50; i++) await frame();
            const url = document.querySelector("canvas").toDataURL("image/png");
            fs.writeFileSync(path.join(a.shots, "game" + $gameMap.mapId() + "-" + name + (a.tag || "") + ".png"), Buffer.from(url.split(",")[1], "base64"));
            shots.push(name);
        }
        C.change(kept, 0);
    } else if (a.shots) {
        const fs = require("fs"), path = require("path"), r = Reactor3D.viewport()._renderer, game = Reactor3D.viewport().camera();
        const cam = game.clone(), p = $gamePlayer;
        const ground = Number.isFinite(p._reactorAlt) ? p._reactorAlt : 0;
        for (const [name, yaw] of [["north", 0], ["east", 90], ["south", 180], ["west", 270]]) {
            cam.position.set(p._realX + 0.5, ground + a.rise, p._realY + 0.5);
            const t = yaw * Math.PI / 180;
            cam.lookAt(cam.position.x + Math.sin(t), cam.position.y + 0.02, cam.position.z - Math.cos(t));
            cam.updateMatrixWorld(true);
            await frame();
            r.render(main._scene, cam);
            const url = r.domElement.toDataURL("image/png");
            fs.writeFileSync(path.join(a.shots, "map" + $gameMap.mapId() + "-" + name + (a.tag || "") + ".png"), Buffer.from(url.split(",")[1], "base64"));
            shots.push(name);
        }
    }
    for (const o of hidden) o.visible = true;
    return { parts, map: $gameMap.mapId(), player: [$gamePlayer.x, $gamePlayer.y, $gamePlayer._reactorAlt], worlds: out, named, shots, far: Reactor3D.viewport().camera().far };
})()
