(async () => {
    // Watches the anchored effects (Reactor3D.EffekseerScene) as they are DRAWN, for one seen flashing somewhere else
    // for a moment. The player is put at `at` and the camera turned to the first live effect's anchor; then every
    // draw of an effect's quad is recorded: where the quad stands, the screen box its shader reads, the target and
    // camera of the pass. A draw is odd when the quad stands away from every anchor, its box is the whole screen, or
    // its picture is not the play's own. Standing still, so nothing should move.
    const args = Object.assign({ seconds: 40, setting: "", at: null }, globalThis.__probeArgs || {});
    const E = Reactor3D.EffekseerScene, viewport = Reactor3D.viewport(), r = viewport._renderer, direct = r.renderBufferDirect, camera = viewport._camera;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const frames = async n => { for (let i = 0; i < n; i++) await frame(); };
    if (args.setting) ConfigManager.graphicsQuality = args.setting;
    if (args.at) { $gamePlayer.locate(args.at[0], args.at[1]); await frames(30); }
    const look = Reactor3D.Camera && Reactor3D.Camera.look;
    const anchors = () => E._live.filter(p => p.placed).map(p => p.world.clone());
    for (let i = 0; i < 120 && !anchors().length; i++) await frame();
    const target = anchors()[0] || null;
    const ndc = () => target ? target.clone().project(camera) : null;
    let aimed = null;
    if (look && target) {
        // Towards the anchor about the vertical, then the pitch that puts it nearest the middle of the screen.
        const dx = target.x - camera.position.x, dz = target.z - camera.position.z;
        look.yaw = (Math.atan2(dx, -dz) * 180 / Math.PI + 360) % 360;
        await frames(20);
        let best = null;
        for (let pitch = -60; pitch <= 60; pitch += 6) { look.pitch = pitch; await frames(6); const p = ndc(); if (p && p.z < 1 && (!best || Math.abs(p.y) < best.off)) best = { pitch, off: Math.abs(p.y) }; }
        if (best) { look.pitch = best.pitch; await frames(20); }
        const p = ndc(); aimed = { yaw: +look.yaw.toFixed(1), pitch: look.pitch, anchorOnScreen: p ? [+p.x.toFixed(2), +p.y.toFixed(2)] : null };
    }
    const key = rt => rt ? (rt.texture && rt.texture.name ? rt.texture.name + " " : "") + rt.width + "x" + rt.height : "screen";
    const passes = new Map(), odd = [], position = new THREE.Vector3();
    let draws = 0, frameNo = 0;
    r.renderBufferDirect = function(cam, scene, geometry, material, object) {
        const u = material && material.uniforms;
        if (u && u.rectMin && u.rectSize) {
            draws++;
            const play = E._live.find(p => p.quad && p.quad.mesh === object) || null;
            position.setFromMatrixPosition(object.matrixWorld);
            const known = anchors(); let off = Infinity; for (const a of known) off = Math.min(off, a.distanceTo(position));
            const rt = key(r.getRenderTarget()), box = [u.rectMin.value.x, u.rectMin.value.y, u.rectSize.value.x, u.rectSize.value.y];
            const k = rt + " | " + (cam.isPerspectiveCamera ? "perspective fov " + cam.fov.toFixed(0) : cam.type) + " | resolution " + u.resolution.value.x + "x" + u.resolution.value.y + (play ? "" : " | NOT A LIVE PLAY'S QUAD");
            passes.set(k, (passes.get(k) || 0) + 1);
            const whole = box[2] >= 0.999 && box[3] >= 0.999, own = !play || !u.map || !play.quad.texture || u.map.value === play.quad.texture;
            if (off > 0.5 || whole || !play || !own || !(play && play.ready)) {
                if (odd.length < 40) odd.push({ frame: frameNo, target: rt, live: !!play, ready: play ? play.ready : null, playFrames: play ? play.frames : null, quadAt: [position.x, position.y, position.z].map(v => +v.toFixed(2)), offAnchor: Number.isFinite(off) ? +off.toFixed(2) : null,
                    box: box.map(v => +v.toFixed(3)), ownPicture: own, mapNull: !!(u.map && !u.map.value) });
            }
        }
        return direct.apply(this, arguments);
    };
    // Readbacks asked for (Reactor3D.GpuEffects.read), in the first half with the look at every loop's third frame
    // as it was before 2026-12-04 (EARLY_LOOK_SETTLED) and in the second half as it is.
    const G = Reactor3D.GpuEffects, read = G.read, reads = { everyLoop: 0, learnedOnly: 0 }; let half = "everyLoop";
    G.read = function() { reads[half]++; return read.apply(this, arguments); };
    const early = E.EARLY_LOOK_SETTLED; E.EARLY_LOOK_SETTLED = true;
    const t0 = performance.now(); let begun = 0; const seen = new WeakSet();
    try { while (performance.now() - t0 < args.seconds * 1000) { await frame(); frameNo++; if (half === "everyLoop" && performance.now() - t0 > args.seconds * 500) { half = "learnedOnly"; E.EARLY_LOOK_SETTLED = false; }
        for (const p of E._live) if (!seen.has(p)) { seen.add(p); begun++; } } }
    finally { r.renderBufferDirect = direct; G.read = read; E.EARLY_LOOK_SETTLED = early; }
    const Q = Reactor3D.Quality, P = Graphics.FramePacing;
    return { map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], quality: Q.setting() + ":g" + Q.g + "c" + Q.c, pacing: !!(P && P._active), frames: frameNo, playsBegun: begun, quadDraws: draws, aimed, readbacksInEachHalf: reads, followPassSize: E.followPassSize,
        passes: [...passes.entries()].map(([k, n]) => ({ pass: k, draws: n })), odd };
})()
