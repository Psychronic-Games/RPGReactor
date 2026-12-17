// Run with bench.cjs --maps=5,81,57 --probe=half-light-targets.
// HalfLight's albedo target, map by map over every 3D map of the project, as a weak card has it (the tier is forced):
// how often a pass asks for it, how often it is made anew, and the framebuffers and textures made and deleted a frame.
(async () => {
    const args = Object.assign({ frames: 120, maps: null, settle: 6000, tier: "weak" }, globalThis.__probeArgs || {});
    const H = Reactor3D.HalfLight, frame = () => new Promise(requestAnimationFrame), was = { albedo: H.albedoFor, t3: Reactor3D.gpuTierOverride, tg: Graphics.gpuTierOverride, colour: Reactor3D.colourOnly };
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const counts = {}, gl = Reactor3D.viewport()._renderer.getContext(), undo = [];
    for (const name of ["createFramebuffer", "deleteFramebuffer", "createTexture", "deleteTexture", "createRenderbuffer", "deleteRenderbuffer"]) { const f = gl[name]; gl[name] = function(...a) { counts[name] = (counts[name] || 0) + 1; return f.apply(this, a); }; undo.push(() => { delete gl[name]; }); }
    let calls = 0, made = 0, sizes = new Set(), views = 0;
    H.albedoFor = function(target) { const before = this._albedo, seen = H._albedos?.has?.(target.depthTexture), result = was.albedo.call(this, target); calls++; if (H._albedos ? !seen : before !== result) made++; sizes.add(target.width + "x" + target.height + "#" + target.depthTexture.id); return result; };
    Reactor3D.gpuTierOverride = Graphics.gpuTierOverride = args.tier;
    const rows = [];
    try {
        const ids = args.maps || $dataMapInfos.filter(Boolean).map(m => m.id);
        for (const id of ids) {
            let data; try { data = JSON.parse(require("fs").readFileSync(require("path").join(process.cwd(), "data", "Map" + String(id).padStart(3, "0") + ".json"), "utf8")); } catch (e) { continue; }
            if (id !== $gameMap.mapId()) { $gamePlayer.reserveTransfer(id, data.width >> 1, data.height >> 1, 2, 0); const t = performance.now(); while (($gameMap.mapId() !== id || !SceneManager._scene?._spriteset || SceneManager.isSceneChanging()) && performance.now() - t < 60000) await frame(); }
            await wait(args.settle);
            if (!Reactor3D.viewport()?.scene?.()) { rows.push({ id, is3D: false }); continue; }
            calls = made = 0; sizes = new Set(); for (const k of Object.keys(counts)) counts[k] = 0;
            for (let i = 0; i < args.frames; i++) await frame();
            rows.push({ id, name: $dataMapInfos[id]?.name, tier: Reactor3D.tier(), frames: args.frames, calls, made, targets: [...sizes], gl: Object.fromEntries(Object.entries(counts).filter(([, n]) => n)) });
        }
    } finally { H.albedoFor = was.albedo; Reactor3D.gpuTierOverride = was.t3; Graphics.gpuTierOverride = was.tg; undo.forEach(f => f()); }
    return rows;
})()
