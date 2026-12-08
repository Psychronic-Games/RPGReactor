(async () => {
    // What the character levels (BenchCrowd.levels) cost the main thread: program changes (gl.useProgram), the
    // levels' own choosing (GeometryDetail.begin), and the frame's work, turn about, levels off and on. Run after --crowd.
    // `__probeArgs.quality`: the Graphics Quality to hold (the laptop's Low by default).
    const a = Object.assign({ quality: "low", turns: 6, frames: 120 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    ConfigManager.graphicsQuality = a.quality;
    for (let i = 0; i < 120; i++) await frame();
    const D = Reactor3D.GeometryDetail, r = Reactor3D.viewport()._renderer, gl = r.getContext();
    const use = gl.useProgram, begin = D.begin;
    let programs = 0, switches = 0, last = null, beginMs = 0;
    gl.useProgram = function(p) { programs++; if (p !== last) switches++; last = p; return use.call(this, p); };
    D.begin = function() { const t = performance.now(); try { return begin.apply(this, arguments); } finally { beginMs += performance.now() - t; } };
    const settle = async () => { const from = Date.now(); while ((D._busy || D._queue.length) && Date.now() - from < 60000) await new Promise(res => setTimeout(res, 200)); for (let i = 0; i < 60; i++) await frame(); };
    const out = [];
    try {
        for (let t = 0; t < a.turns; t++) {
            const on = t % 2 === 1;
            BenchCrowd.levels = on;
            await settle();
            programs = 0; switches = 0; beginMs = 0;
            let work = 0;
            for (let i = 0; i < a.frames; i++) { await frame(); work += Graphics._fpsCounter ? Graphics._fpsCounter.duration || 0 : 0; }
            const programCount = r.info && r.info.programs ? r.info.programs.length : null;
            out.push({ on, useProgram: +(programs / a.frames).toFixed(1), programSwitches: +(switches / a.frames).toFixed(1), beginMs: +(beginMs / a.frames).toFixed(3), workMs: +(work / a.frames).toFixed(2), programs: programCount });
        }
    } finally { gl.useProgram = use; D.begin = begin; BenchCrowd.levels = true; }
    return out;
})()
