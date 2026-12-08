(async () => {
    // The characters' triangles and draws a picture, by pass, with the 2026-12-06 level switches off and on
    // (GeometryDetail.SHAPED_LEVELS, CUTOUT_LEVELS, FarParts.SOFT_FAR), turn about, each after the levels arrive.
    // Run after --crowd. `__probeArgs.shots`: a picture of each turn into that folder (off.png, on.png).
    const D = Reactor3D.GeometryDetail, F = Reactor3D.FarParts, a = globalThis.__probeArgs || {};
    const r = Reactor3D.viewport()._renderer, direct = r.renderBufferDirect;
    const holders = () => [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()];
    const charRoots = () => new Set(holders().filter(h => h.object && h.object.userData && h.object.userData.animated).map(h => h.object));
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const settle = async () => { const from = Date.now(); while ((D._busy || D._queue.length) && Date.now() - from < 60000) await new Promise(res => setTimeout(res, 200)); for (let i = 0; i < 30; i++) await frame(); };
    const set = on => { D.SHAPED_LEVELS = on; D.CUTOUT_LEVELS = on; F.SOFT_FAR = on; };
    const measure = async () => {
        const roots = charRoots(), whose = new WeakMap();
        const isChar = o => { let v = whose.get(o); if (v === undefined) { v = false; for (let p = o; p; p = p.parent) if (roots.has(p)) { v = true; break; } whose.set(o, v); } return v; };
        const passes = {};
        r.renderBufferDirect = function(cam, sc, geometry, material, object) {
            if (isChar(object)) {
                const rt = r.getRenderTarget(), key = rt ? rt.width + "x" + rt.height + (rt.depthTexture ? " depth" : "") : "screen";
                const all = geometry.index ? geometry.index.count : geometry.attributes.position.count;
                const row = passes[key] || (passes[key] = { draws: 0, tris: 0 });
                row.draws++; row.tris += all / 3;
            }
            return direct.apply(this, arguments);
        };
        const N = 60;
        try { for (let i = 0; i < N; i++) await frame(); } finally { r.renderBufferDirect = direct; }
        for (const k in passes) { passes[k].draws = +(passes[k].draws / N).toFixed(1); passes[k].tris = Math.round(passes[k].tris / N); }
        return passes;
    };
    const shot = async name => {
        if (!a.shots) return;
        await frame();
        const canvas = document.querySelector("canvas"), url = canvas.toDataURL("image/png");
        require("fs").writeFileSync(require("path").join(a.shots, name + ".png"), Buffer.from(url.split(",")[1], "base64"));
    };
    if (a.quality) { ConfigManager.graphicsQuality = a.quality; for (let i = 0; i < 90; i++) await frame(); }
    // `light`: Carol's crowd in place of the Builder's; `once`: one turn, levels on.
    if (a.light) { BenchCrowd.forge = false; for (let i = 0; i < 90; i++) await frame(); }
    if (a.once) { set(true); await settle(); return [{ on: true, passes: await measure() }]; }
    const out = [];
    for (const on of [false, true, false, true]) {
        set(on); await settle();
        out.push({ on, passes: await measure() });
        if (out.length >= 3) await shot(on ? "on" : "off");
    }
    set(true);
    return out;
})()
