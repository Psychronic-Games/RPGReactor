(async () => {
    // What ShaderWarmup.SKIP_SETTLED saves (runtime 20261209.8): the time hide() takes each frame with the skip on
    // and off, by turns, standing still and then walking. hide() is the per-draw scene check that holds a mesh out
    // of the draw until its program has compiled.
    const W = Reactor3D.ShaderWarmup, hide = W.hide;
    let ms = 0, calls = 0;
    W.hide = function() { const a = performance.now(); try { return hide.apply(this, arguments); } finally { ms += performance.now() - a; calls++; } };
    const frame = () => new Promise(r => requestAnimationFrame(r));
    const walk = async (on) => {
        if (!on) return;
        const d = [6, 2, 4, 8][Math.floor(performance.now() / 1500) % 4];
        if (!$gamePlayer.isMoving()) $gamePlayer.moveStraight(d);
    };
    const turn = async (skip, walking) => {
        W.SKIP_SETTLED = skip;
        for (let i = 0; i < 60; i++) { await walk(walking); await frame(); }
        ms = 0; calls = 0;
        const from = performance.now(); let frames = 0;
        while (performance.now() - from < 3000) { await walk(walking); await frame(); frames++; }
        return { skip, walking, usPerFrame: +(ms * 1000 / frames).toFixed(1), callsPerFrame: +(calls / frames).toFixed(2) };
    };
    const meshes = (() => { let n = 0; Reactor3D.viewport().scene().traverse(o => { if (o.isMesh) n++; }); return n; })();
    const out = [];
    for (const walking of [false, true]) for (const skip of [true, false, true, false]) out.push(await turn(skip, walking));
    W.hide = hide; W.SKIP_SETTLED = true;
    return { meshes, out };
})()
