// Run with bench.cjs --probe=small-costs. What several suspected per-frame costs come to, measured in the running game.
(async () => {
    const frame = () => new Promise(requestAnimationFrame), out = { revision: RPG_REACTOR_RUNTIME_REVISION, gpu: Graphics.gpuDescription, map: $gameMap.mapId() };
    const time = (count, f) => { let best = Infinity; for (let r = 0; r < 7; r++) { const t = performance.now(); for (let i = 0; i < count; i++) f(i); best = Math.min(best, (performance.now() - t) / count * 1000); } return +best.toFixed(3); };
    const gl = Graphics._app.renderer.gl;
    // AG-A01-032 and 033: limits and unpack state asked of the card.
    out.microsecondsPerCall = { maxTextureSize: time(5000, () => gl.getParameter(gl.MAX_TEXTURE_SIZE)), unpackAlignment: time(5000, () => gl.getParameter(gl.UNPACK_ALIGNMENT)), framebufferBinding: time(5000, () => gl.getParameter(gl.FRAMEBUFFER_BINDING)) };
    // AG-A01-024: the four colour setters every frame runs.
    const ss = SceneManager._scene._spriteset, f = new ColorFilter();
    out.microsecondsPerCall.colourSettersAFrame = time(5000, () => { f.setBlendColor([0, 0, 0, 0]); f.setColorTone([0, 0, 0, 0]); f.setBlendColor([0, 0, 0, 0]); f.setBrightness(255); });
    // AG-A01-012: a TilingSprite whose picture is taken away.
    const bitmap = new Bitmap(64, 64); bitmap.fillAll("#ff00ff");
    const tiling = new TilingSprite(bitmap); tiling.move(0, 0, 64, 64); Graphics._app.stage.addChild(tiling);
    const pixel = () => { const t = PIXI.RenderTexture.create({ width: 64, height: 64 }); Graphics._app.renderer.render({ container: tiling, target: t }); const p = Array.from(Graphics._app.renderer.extract.pixels({ target: t }).pixels.slice(0, 4)); t.destroy(true); return p; };
    try { for (let i = 0; i < 3; i++) await frame(); const shown = pixel(); tiling.bitmap = null; for (let i = 0; i < 3; i++) await frame(); out.tilingSprite = { withPicture: shown, afterNull: pixel() }; } catch (e) { out.tilingSprite = String(e); }
    Graphics._app.stage.removeChild(tiling);
    // AG-A01-027: the menu's blurred background, drawn live, against the same without its blur.
    const clock = Reactor3D.Quality.GpuClock, medians = v => v.sort((a, b) => a - b)[v.length >> 1];
    SceneManager.push(Scene_Menu);
    for (let i = 0; i < 600 && !(SceneManager._scene instanceof Scene_Menu && SceneManager._scene.isActive()); i++) await frame();
    const back = SceneManager._scene._backgroundSprite, blur = back && back.filters && Array.from(back.filters);
    const ext = gl.getExtension("EXT_disjoint_timer_query_webgl2"), renderer = Graphics._app.renderer;
    const draw = async () => { const q = gl.createQuery(), t = performance.now(); gl.beginQuery(ext.TIME_ELAPSED_EXT, q); renderer.render(Graphics._app.stage); gl.endQuery(ext.TIME_ELAPSED_EXT); const main = performance.now() - t; for (let i = 0; i < 60 && !gl.getQueryParameter(q, gl.QUERY_RESULT_AVAILABLE); i++) await frame(); const card = gl.getQueryParameter(q, gl.QUERY_RESULT) / 1e6; gl.deleteQuery(q); return { main, card }; };
    if (ext && blur && blur.length) {
        const rows = { blurred: [], plain: [] };
        for (let i = 0; i < 60; i++) for (const name of ["blurred", "plain"]) { back.filters = name === "blurred" ? blur : []; rows[name].push(await draw()); }
        back.filters = blur;
        out.menu = Object.fromEntries(Object.entries(rows).map(([n, v]) => [n, { mainMs: +medians(v.map(r => r.main)).toFixed(3), cardMs: +medians(v.map(r => r.card)).toFixed(3) }]));
    } else out.menu = { blur: blur ? blur.length : null, timer: !!ext };
    SceneManager.pop();
    for (let i = 0; i < 1200 && !(SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()); i++) await frame();
    return out;
})()
