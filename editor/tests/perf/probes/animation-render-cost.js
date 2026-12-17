// Run with bench.cjs --probe=animation-render-cost. No quality or resolution overrides.
// The enabled flags describe filter eligibility. Frame intervals include CPU and scheduling.
(async () => {
    const half = Reactor3D.HalfLight, original = half.albedoFor;
    const renderer = Graphics._app.renderer, scene = SceneManager._scene, ss = scene._spriteset;
    const intervals = [], samples = [];
    let calls = 0, replacements = 0;
    half.albedoFor = function(target) {
        const before = this._albedos ? this._albedos.get(target.depthTexture) : this._albedo;
        const result = original.call(this, target);
        calls++;
        if (before !== result) replacements++;
        return result;
    };
    try {
        for (let i = 0; i < 20; i++) await new Promise(requestAnimationFrame);
        let last = await new Promise(requestAnimationFrame);
        calls = replacements = 0;
        for (let i = 0; i < 200; i++) {
            const now = await new Promise(requestAnimationFrame);
            intervals.push(now - last);
            last = now;
            if (i % 40 === 0) samples.push({
                resolution: renderer.resolution,
                filters: [scene, ss, ss?._baseSprite].map(node => node?.filters?.map(f => f.enabled) || [])
            });
        }
        intervals.sort((a, b) => a - b);
        return { samples, calls, replacements, frameIntervalMs: {
            median: (intervals[99] + intervals[100]) / 2, p95: intervals[189], p99: intervals[197]
        } };
    } finally {
        half.albedoFor = original;
    }
})()
