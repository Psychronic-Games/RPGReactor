(async () => {
    // Which way the anchored effects are drawn here (in the 3D context, or on the overlay canvas and copied), at what
    // share of the screen, and whether the overlay canvas is ever left holding a picture when a frame is shown: the
    // overlay sits over the game, so a picture left on it shows wherever it was drawn.
    const args = Object.assign({ seconds: 30, at: null }, globalThis.__probeArgs || {});
    const E = Reactor3D.EffekseerScene, viewport = Reactor3D.viewport(), camera = viewport._camera;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    if (args.at) { $gamePlayer.locate(args.at[0], args.at[1]); for (let i = 0; i < 30; i++) await frame(); }
    const look = Reactor3D.Camera && Reactor3D.Camera.look;
    if (look && args.look) { look.yaw = args.look[0]; look.pitch = args.look[1]; for (let i = 0; i < 30; i++) await frame(); }
    const overlay = Graphics._effekseerCanvas, gl = Graphics._effekseerGL;
    const style = overlay ? getComputedStyle(overlay) : null;
    const info = { overlay: overlay ? { size: [overlay.width, overlay.height], shown: style.display + "/" + style.visibility + " opacity " + style.opacity, inDocument: document.contains(overlay), z: style.zIndex } : null,
        passBudget: E.passBudget ? E.passBudget() : null, emptyAfter: E.EMPTY_AFTER, learn: E.learnInterval ? E.learnInterval() : null, settled: E.settledInterval ? E.settledInterval() : null, history: E.historyWanted ? E.historyWanted() : null };
    // The overlay's pixels as each frame is shown: a few points across it read back (its own context, after the frame's work).
    let frames = 0, dirtyShown = 0, litShown = 0; const lit = [];
    const px = new Uint8Array(4), w = overlay ? overlay.width : 0, h = overlay ? overlay.height : 0;
    const points = []; for (let y = 1; y < 12; y++) for (let x = 1; x < 20; x++) points.push([Math.floor(w * x / 20), Math.floor(h * y / 12)]);
    const paths = { gpu: 0, overlay: 0 }, scales = new Map(); const seen = new WeakSet();
    const t0 = performance.now();
    while (performance.now() - t0 < args.seconds * 1000) {
        await frame(); frames++;
        for (const p of E._live) { if (!seen.has(p)) { seen.add(p); if (p.sprite && p.sprite._effectContext) paths.gpu++; else paths.overlay++; }
            const u = p.quad.material.uniforms; const k = (u.rectSize.value.x * (w || 1)).toFixed(0) + "x" + (u.rectSize.value.y * (h || 1)).toFixed(0) + (p._gpuEffectTarget ? " in " + p._gpuEffectTarget.width + "x" + p._gpuEffectTarget.height : ""); scales.set(k, (scales.get(k) || 0) + 1); }
        if (Graphics._effekseerOverlayDirty) dirtyShown++;
        if (gl && !gl.isContextLost() && frames % 2 === 0) {
            let any = 0, first = null;
            try { gl.bindFramebuffer(gl.FRAMEBUFFER, null); for (const [x, y] of points) { gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); if (px[3] > 8) { any++; if (!first) first = [x, y]; } } } catch (e) { any = -1; }
            if (any > 0) { litShown++; if (lit.length < 12) lit.push({ frame: frames, points: any, firstAt: first }); }
        }
    }
    return { map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], quality: Reactor3D.Quality.setting() + ":g" + Reactor3D.Quality.g + "c" + Reactor3D.Quality.c, info, frames, playsBegun: paths,
        boxes: [...scales.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, n]) => k + " x" + n), overlayMarkedDirtyWhenShown: dirtyShown, overlayHeldPictureWhenShown: litShown, lit };
})()
