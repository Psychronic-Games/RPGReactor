(async () => {
    // How many times a refresh the 3D world is drawn into its main target, and what each of those draws is: with the
    // distance levels on and off by turns (char-cost.js saw 1.45 times the draws a refresh with them on).
    const viewport = Reactor3D.viewport(), r = viewport._renderer, D = Reactor3D.GeometryDetail, Q = Reactor3D.Quality, P = Graphics.FramePacing;
    const render = r.render, direct = r.renderBufferDirect;
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const key = rt => rt ? (rt.texture && rt.texture.name ? rt.texture.name : "") + rt.width + "x" + rt.height + (rt.depthTexture ? " depth" : "") : "screen";
    const judge = Q.tickEnd; Q.tickEnd = function() { this.GpuClock.end(); };
    const measure = async (label, ticks) => {
        const kinds = new Map(), perTick = new Map(); let mainThisTick = 0, draws = 0, current = null, updates = Graphics.frameCount, refreshes = Graphics.refreshCount;
        r.render = function(scene, camera) {
            const k = key(r.getRenderTarget()) + " | " + (scene.name || scene.type) + (scene.overrideMaterial ? " override:" + scene.overrideMaterial.type : "") + " | layers " + camera.layers.mask + " | " + (camera.name || camera.type);
            const row = kinds.get(k) || { render: k, calls: 0, draws: 0 }; row.calls++; kinds.set(k, row);
            const before = current; current = row;
            if (/^1195x672 depth|^\d+x\d+ depth/.test(k) && !/shadow/.test(k) && (scene.name || scene.type) === (viewport.scene().name || viewport.scene().type)) mainThisTick++;
            try { return render.apply(this, arguments); } finally { current = before; }
        };
        r.renderBufferDirect = function() { draws++; if (current) current.draws++; return direct.apply(this, arguments); };
        const t0 = performance.now(); let work = 0;
        for (let i = 0; i < ticks; i++) { mainThisTick = 0; await frame(); perTick.set(mainThisTick, (perTick.get(mainThisTick) || 0) + 1); work += Graphics._fpsCounter.duration || 0; }
        const ms = (performance.now() - t0) / ticks;
        r.render = render; r.renderBufferDirect = direct;
        return { label, tickMs: +ms.toFixed(2), workMs: +(work / ticks).toFixed(2), drawsPerTick: Math.round(draws / ticks), updatesPerTick: +((Graphics.frameCount - updates) / ticks).toFixed(2), refreshesPerTick: +((Graphics.refreshCount - refreshes) / ticks).toFixed(2),
            ticksByMainRenders: Object.fromEntries([...perTick.entries()].sort((a, b) => a[0] - b[0])), pacing: { active: !!P._active, ratio: P.ratio ? +P.ratio().toFixed(2) : null },
            renders: [...kinds.values()].map(k => ({ render: k.render, perTick: +(k.calls / ticks).toFixed(2), drawsEach: Math.round(k.draws / k.calls) })).sort((a, b) => b.perTick * b.drawsEach - a.perTick * a.drawsEach).slice(0, 10) };
    };
    const out = [];
    try {
        out.push(await measure("levels on", 200));
        D.enabled = false; for (let i = 0; i < 40; i++) await frame();
        out.push(await measure("levels off", 200));
        D.enabled = true; for (let i = 0; i < 40; i++) await frame();
        out.push(await measure("levels on again", 200));
        D.enabled = false; for (let i = 0; i < 40; i++) await frame();
        out.push(await measure("levels off again", 200));
    } finally { D.enabled = true; r.render = render; r.renderBufferDirect = direct; Q.tickEnd = judge; }
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, levels: Q.setting() + ":g" + Q.g + "c" + Q.c, vsync: Graphics.FrameLimit.vsync(), screenHz: globalThis.RPG_REACTOR_SCREEN_HZ, out } };
})()
