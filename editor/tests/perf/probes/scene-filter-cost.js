// Run with bench.cjs --probe=scene-filter-cost [--probe-args={"out":"<folder>","seconds":3}].
// The three scene-wide colour passes (scene, spriteset, its base sprite) at canvas pixel ratios 1, 1.25 and 2:
//   stock    as the runtime has them
//   off      taken out (what skipping them would draw)
//   inherit  kept, at the renderer's own resolution in place of 1
//   before   at one pixel to a game pixel (runtime 20261217.4 and earlier; --probe-args={"variants":["stock","before"]})
// What one refresh costs under each, by turns in one session, and the pixels of one and the same moment.
(async () => {
    const args = Object.assign({ ratios: [1, 1.25, 2], seconds: 3, rounds: 3, quality: "high", variants: ["stock", "off", "inherit"], out: "" }, globalThis.__probeArgs || {});
    const scene = SceneManager._scene, ss = scene._spriteset, renderer = Graphics._app.renderer, gl = renderer.gl;
    const filters = [scene._colorFilter, ss._overallColorFilter, ss._baseColorFilter];
    const Q = Reactor3D.Quality, clock = Q.GpuClock, frame = () => new Promise(requestAnimationFrame);
    const wait = async ms => { const until = performance.now() + ms; while (performance.now() < until) await frame(); };
    const was = { ratio: Graphics.canvasPixelRatio, quality: ConfigManager.graphicsQuality, tick: Q.tickBegin, res: filters.map(f => f.resolution) };
    const FS = renderer.filter, push = FS.push; let passes = 0, pixels = 0;
    // A pass that was not skipped is a render to a texture of its own and a draw back.
    const pop = FS.pop;
    FS.pop = function(...a) { const d = this._filterStack[this._filterStackIndex - 1]; if (d && !d.skip) { passes++; pixels += d.bounds.width * d.bounds.height * d.resolution * d.resolution; } return pop.apply(this, a); };
    Q.tickBegin = function(now) { was.tick.call(this, now); if (this.gpuClock) this.GpuClock.begin(); };
    const set = variant => filters.forEach((f, i) => { f.enabled = variant !== "off"; f.resolution = variant === "inherit" ? "inherit" : variant === "before" ? 1 : was.res[i]; });
    const read = () => { Graphics._app.render(); const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, p = new Uint8Array(w * h * 4); gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); return { p, w, h }; };
    const compare = (a, b) => { let sum = 0, most = 0, n = 0; for (let i = 0; i < a.p.length; i++) { const d = Math.abs(a.p[i] - b.p[i]); sum += d; if (d > most) most = d; if (d > 2) n++; } return { mean: +(sum / a.p.length).toFixed(4), max: most, over2: +(n / a.p.length).toFixed(5) }; };
    const detail = a => { let sum = 0; for (let y = 0; y < a.h; y++) for (let x = 1; x < a.w; x++) { const i = (y * a.w + x) * 4; sum += Math.abs(a.p[i + 1] - a.p[i - 3]); } return +(sum / (a.w * a.h)).toFixed(3); };
    const save = (a, name) => { if (!args.out) return; const c = document.createElement("canvas"), w = Math.min(640, a.w), h = Math.min(400, a.h), x0 = (a.w - w) >> 1, y0 = (a.h - h) >> 1; c.width = w; c.height = h; const g = c.getContext("2d"), im = g.createImageData(w, h);
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const s = ((a.h - 1 - y - y0) * a.w + x + x0) * 4, d = (y * w + x) * 4; for (let k = 0; k < 3; k++) im.data[d + k] = a.p[s + k]; im.data[d + 3] = 255; }
        g.putImageData(im, 0, 0); require("fs").writeFileSync(require("path").join(args.out, name + ".png"), Buffer.from(c.toDataURL("image/png").split(",")[1], "base64")); };
    const median = v => { v = v.filter(Number.isFinite).sort((a, b) => a - b); return v.length ? +v[v.length >> 1].toFixed(3) : null; };
    const at = (v, q) => v.length ? +v[Math.min(v.length - 1, Math.floor(v.length * q))].toFixed(2) : null;
    const result = { map: $gameMap.mapId(), gpu: Graphics.gpuDescription, revision: RPG_REACTOR_RUNTIME_REVISION, filterResolution: was.res, rows: [], pictures: [] };
    try {
        ConfigManager.graphicsQuality = args.quality;
        for (const ratio of args.ratios) {
            Graphics.canvasPixelRatio = () => ratio; Graphics._updateCanvas(); set("stock");
            await wait(3000);
            const turns = Object.fromEntries(args.variants.map(name => [name, []]));
            for (let round = 0; round < args.rounds; round++) for (const variant of Object.keys(turns)) {
                set(variant); await wait(800);
                const sum = clock._sum, count = clock._count, t0 = performance.now(), gaps = []; let n = 0, work = 0, last = t0; passes = pixels = 0;
                while (performance.now() - t0 < args.seconds * 1000) { await frame(); const now = performance.now(); gaps.push(now - last); last = now; n++; work += Graphics._fpsCounter?.duration || 0; }
                turns[variant].push({ card: clock._count - count >= 8 ? (clock._sum - sum) / (clock._count - count) : NaN, main: work / n, passes: passes / n, megapixels: pixels / n / 1e6, gaps });
            }
            for (const [variant, list] of Object.entries(turns)) { const gaps = list.flatMap(t => t.gaps).sort((a, b) => a - b);
                result.rows.push({ ratio, variant, canvas: [Graphics._canvas.width, Graphics._canvas.height], cardMs: median(list.map(t => t.card)), cardRange: [Math.min(...list.map(t => t.card)), Math.max(...list.map(t => t.card))].map(v => +v.toFixed(3)), mainMs: median(list.map(t => t.main)), passesPerRefresh: +list[0].passes.toFixed(2), filteredMegapixels: +list[0].megapixels.toFixed(2), gap: { median: at(gaps, 0.5), p95: at(gaps, 0.95), p99: at(gaps, 0.99) } }); }
            // One moment, nothing updated between the draws: neutral, then under a half fade, where the passes are needed.
            for (const state of ["neutral", "faded"]) {
                if (state === "faded") { scene._colorFilter.setBlendColor([0, 0, 0, 96]); ss._baseColorFilter.setColorTone([40, 0, -40, 60]); }
                const shots = {}; for (const variant of state === "faded" ? ["stock", "before", "inherit"] : ["stock", "before", "off", "inherit"]) { set(variant); shots[variant] = read(); if (variant === "stock") shots.again = read(); save(shots[variant], `map${result.map}-${ratio}x-${state}-${variant}`); }
                result.pictures.push({ ratio, state, detail: Object.fromEntries(Object.entries(shots).filter(([k]) => k !== "again").map(([k, v]) => [k, detail(v)])), stockTwice: compare(shots.stock, shots.again), stockBefore: compare(shots.stock, shots.before), worldScale: Reactor3D.Quality.viewScale(), qualityLevel: Q.level, stockInherit: compare(shots.stock, shots.inherit), ...(shots.off ? { stockOff: compare(shots.stock, shots.off), inheritOff: compare(shots.inherit, shots.off) } : {}) });
            }
            set("stock");
        }
    } finally {
        set("stock"); FS.pop = pop; Q.tickBegin = was.tick; Graphics.canvasPixelRatio = was.ratio; ConfigManager.graphicsQuality = was.quality; Graphics._updateCanvas();
    }
    return result;
})()
