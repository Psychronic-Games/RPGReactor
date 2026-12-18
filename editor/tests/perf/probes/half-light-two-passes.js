// Run with bench.cjs --maps="10,30,30" --probe=half-light-two-passes.
// A 3D map whose characters are sprites draws its world in two passes (below and above), each with a depth texture of
// its own. On a weak card both take HalfLight. Forced here (the Demo's characters are models): what HalfLight's target
// does over a second, and what a refresh costs, against the same two passes with a target kept for each.
(async () => {
    const args = Object.assign({ seconds: 3, rounds: 4 }, globalThis.__probeArgs || {});
    const R = Reactor3D, H = R.HalfLight, Q = R.Quality, clock = Q.GpuClock, frame = () => new Promise(requestAnimationFrame);
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const was = { models: R.hasEventModels, t3: R.gpuTierOverride, tg: Graphics.gpuTierOverride, albedo: H.albedoFor, tick: Q.tickBegin, ratio: Graphics.canvasPixelRatio };
    const gl = R.viewport()._renderer.getContext(), counts = {}, undo = [];
    for (const name of ["createFramebuffer", "deleteFramebuffer", "createTexture", "deleteTexture"]) { const f = gl[name]; gl[name] = function(...a) { counts[name] = (counts[name] || 0) + 1; return f.apply(this, a); }; undo.push(() => { delete gl[name]; }); }
    Q.tickBegin = function(now) { was.tick.call(this, now); if (this.gpuClock) this.GpuClock.begin(); };
    R.hasEventModels = () => false; R.gpuTierOverride = Graphics.gpuTierOverride = "weak";
    // "one": the single slot of 20261217.4. "kept": a slot for each depth texture.
    const slots = new Map(), calls = { n: 0 };
    const one = function(target) { calls.n++; let a = this.__one; if (!a || a.width !== target.width || a.height !== target.height || a.depthTexture !== target.depthTexture) { if (a) { a.depthTexture = null; a.dispose(); } a = this.__one = make(target); } return a; };
    const kept = function(target) { calls.n++; let a = slots.get(target.depthTexture); if (!a || a.width !== target.width || a.height !== target.height) { if (a) { a.depthTexture = null; a.dispose(); } slots.set(target.depthTexture, a = make(target)); } return a; };
    const make = target => { const a = new THREE.WebGLRenderTarget(target.width, target.height, { depthBuffer: true, stencilBuffer: false, depthTexture: target.depthTexture, colorSpace: THREE.SRGBColorSpace, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false }); a.isXRRenderTarget = true; a.texture.internalFormat = "RGBA8"; return a; };
    const median = v => { v = v.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? +v[v.length >> 1].toFixed(3) : null; }, at = (v, q) => +v[Math.min(v.length - 1, Math.floor(v.length * q))].toFixed(2);
    const rows = { one: [], kept: [], asShipped: [] };
    // Something in the upper pass, as star tiles are: a lit panel in front of the camera. The game makes its upper sprite with the map, so the scene is told there is an upper half first.
    const spriteset = SceneManager._scene._spriteset, state = spriteset._reactor3d, panel = new THREE.Mesh(new THREE.BoxGeometry(2, 0.2, 2), R.litMaterial(new THREE.MeshLambertMaterial({ color: 0x888888 })) || undefined);
    panel.position.set($gamePlayer.x + 0.5, 4, $gamePlayer.y + 0.5); state.scene.aboveGroup().add(panel);
    if (!spriteset._reactor3dAbove) { state.viewport._generation++; spriteset.createReactor3DSprite(state.viewport, state.scene); }
    const upper = !!spriteset._reactor3dAbove;
    try {
        await wait(5000);
        for (let round = 0; round < args.rounds; round++) for (const name of ["one", "kept", "asShipped"]) {
            H.albedoFor = name === "asShipped" ? function(t) { calls.n++; return was.albedo.call(this, t); } : name === "one" ? one : kept; await wait(700);
            for (const k in counts) counts[k] = 0; calls.n = 0;
            const sum = clock._sum, count = clock._count, t0 = performance.now(), gaps = []; let n = 0, work = 0, last = t0;
            while (performance.now() - t0 < args.seconds * 1000) { await frame(); const now = performance.now(); gaps.push(now - last); last = now; n++; work += Graphics._fpsCounter?.duration || 0; }
            rows[name].push({ main: work / n, card: clock._count - count >= 8 ? (clock._sum - sum) / (clock._count - count) : NaN, refreshes: n, calls: calls.n, gl: Object.assign({}, counts), gaps });
        }
    } finally { state.scene.aboveGroup().remove(panel); H.albedoFor = was.albedo; R.hasEventModels = was.models; R.gpuTierOverride = was.t3; Graphics.gpuTierOverride = was.tg; Q.tickBegin = was.tick; undo.forEach(f => f()); for (const a of [...slots.values(), H.__one]) if (a) { a.depthTexture = null; a.dispose(); } delete H.__one; }
    return { upper, map: $gameMap.mapId(), revision: RPG_REACTOR_RUNTIME_REVISION, gpu: Graphics.gpuDescription, rows: Object.fromEntries(Object.entries(rows).map(([name, list]) => { const gaps = list.flatMap(r => r.gaps).sort((a, b) => a - b); return [name, { mainMs: median(list.map(r => r.main)), mainRange: [Math.min(...list.map(r => r.main)), Math.max(...list.map(r => r.main))].map(v => +v.toFixed(2)), cardMs: median(list.map(r => r.card)), gap: { median: at(gaps, .5), p95: at(gaps, .95), p99: at(gaps, .99) }, refreshes: list[0].refreshes, halfLightPasses: list[0].calls, gl: list[0].gl }]; })) };
})()
