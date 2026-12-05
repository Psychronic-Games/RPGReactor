(async () => {
    // What a frame costs at each of the player's fixed Graphics Quality settings, where the game stands: refreshes and
    // world pictures a second, the card's ms and the main thread's ms a refresh. Run uncapped. The setting is put back.
    const SPAN = 5000, SETTLE = 3000;
    const Q = Reactor3D.Quality, viewport = Reactor3D.viewport(), scene = viewport.scene(), r = viewport._renderer, render0 = r.render;
    const was = ConfigManager.graphicsQuality;
    const turn = setting => new Promise(res => {
        ConfigManager.graphicsQuality = setting;
        let world = 0, draws = 0; const direct = r.renderBufferDirect;
        r.render = function(sc, cam) { if (sc === scene && cam.isPerspectiveCamera) world++; return render0.apply(this, arguments); };
        r.renderBufferDirect = function() { draws++; return direct.apply(this, arguments); };
        let n = 0, t0 = 0, last = 0, first = 0, work = 0, gpu = 0; const gaps = [];
        const tick = () => { const now = performance.now(); if (!t0) t0 = now;
            if (now - t0 > SETTLE) { if (last) { n++; gaps.push(now - last); work += Graphics._fpsCounter.duration || 0; gpu += Q.GpuClock.recent || 0; } else { world = 0; draws = 0; first = now; } last = now; }
            if (now - t0 < SETTLE + SPAN) requestAnimationFrame(tick);
            else { r.render = render0; r.renderBufferDirect = direct; const seconds = (last - first) / 1000; gaps.sort((a, b) => a - b);
                const target = r.getRenderTarget && viewport._target ? [viewport._target.width, viewport._target.height] : null;
                res({ setting, levels: "g" + Q.g + "c" + Q.c, scale: +Q.viewScale().toFixed(2), refreshes: +(n / seconds).toFixed(1), pictures: +(world / seconds).toFixed(1), cardMs: +(gpu / Math.max(1, n)).toFixed(2),
                    workMs: +(work / Math.max(1, n)).toFixed(2), p95gap: +(gaps[Math.floor(gaps.length * 0.95)] || 0).toFixed(1), drawsPerRefresh: Math.round(draws / Math.max(1, n)) }); } };
        requestAnimationFrame(tick);
    });
    const rows = []; let error = null;
    try { for (const s of ["low", "medium", "high", "low", "medium", "high"]) rows.push(await turn(s)); } catch (e) { error = String(e && e.stack || e); } finally { ConfigManager.graphicsQuality = was; r.render = render0; }
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], vsync: Graphics.FrameLimit.vsync(), limit: Graphics.FrameLimit.rate(), canvas: [Graphics._canvas.width, Graphics._canvas.height], error, rows } };
})()
