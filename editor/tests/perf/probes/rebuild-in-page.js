(async () => {
    // The editor's model rebuild run in a real browser page (this game's), where its pictures go through a canvas
    // and the work through a worker, as in the editor: the optimizer's scripts are loaded from the project's own
    // js/ folder (copy editor/src/utils/{VertexCacheOrder,QuadricDecimator,SurfaceRebake,GlbOptimizer}.js there
    // first), each model named in `models` (paths under the project) is rebuilt and written to `out` beside a line
    // of what happened. Nothing in the project is changed.
    const args = Object.assign({ models: [], out: "", triangles: 0 }, globalThis.__probeArgs || {});
    const fs = require("fs"), path = require("path");
    for (const name of ["VertexCacheOrder.js", "QuadricDecimator.js", "SurfaceRebake.js", "GlbOptimizer.js"]) {
        await new Promise((resolve, reject) => { const tag = document.createElement("script"); tag.src = "js/" + name; tag.onload = resolve; tag.onerror = () => reject(new Error("could not load js/" + name)); document.head.appendChild(tag); });
    }
    const O = window.RRGlbOptimizer, base = process.cwd();   // the game is started in its project folder
    const results = [];
    for (const model of args.models) {
        const file = path.join(base, model), bytes = new Uint8Array(fs.readFileSync(file));
        const before = O.analyze(bytes), stages = [];
        let worker = false;
        const settings = Object.assign({ encodeImage: O.canvasEncoder(), onProgress: (share, stage) => { if (stages[stages.length - 1] !== stage) stages.push(stage); } }, O.PRESETS.rebuild);
        if (args.triangles > 0) settings.rebuildTriangles = args.triangles;
        // (Whether the worker did the work: the page's own Worker is watched for the rebuild's.)
        const NativeWorker = window.Worker; window.Worker = function(url, options) { worker = true; return new NativeWorker(url, options); };
        const t0 = performance.now();
        let result, error = null;
        try { result = await O.optimize(bytes, settings); } catch (e) { error = String(e && e.stack || e); }
        window.Worker = NativeWorker;
        const seconds = +((performance.now() - t0) / 1000).toFixed(1);
        if (error || !result) { results.push({ model, error }); continue; }
        const after = O.analyze(result.bytes);
        if (args.out) { fs.mkdirSync(args.out, { recursive: true }); fs.writeFileSync(path.join(args.out, path.basename(model)), Buffer.from(result.bytes)); }
        results.push({ model: path.basename(model), seconds, worker, stages, triangles: [before.triangles, after.triangles], megabytes: [+(before.bytes / 1048576).toFixed(1), +(after.bytes / 1048576).toFixed(1)],
            pictures: after.images.map(i => i.width + "x" + i.height + " " + i.mimeType + " " + (i.bytes / 1048576).toFixed(2) + "MB"), materials: after.materials, notes: result.notes });
    }
    return { results };
})()
