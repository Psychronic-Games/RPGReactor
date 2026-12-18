// Run with bench.cjs --maps="1,22,25" --probe=hdr-enlarged --probe-args={"out":"<folder>"}.
// An HDR animation on the player at canvas ratios 1 and 2, with the scene's colour passes as they are and at one pixel
// to a game pixel: the size of its light buffer, and a picture of each.
(async () => {
    const args = Object.assign({ animation: 133, ratios: [1, 2], at: [4, 12, 25, 40], out: "" }, globalThis.__probeArgs || {}), fs = require("fs"), path = require("path");
    const scene = SceneManager._scene, ss = scene._spriteset, gl = Graphics._app.renderer.gl, frame = () => new Promise(requestAnimationFrame);
    const filters = [scene._colorFilter, ss._overallColorFilter, ss._baseColorFilter], was = filters.map(f => f.resolution), ratioWas = Graphics.canvasPixelRatio;
    const id = $dataAnimations.length; $dataAnimations[id] = Object.assign({}, $dataAnimations[args.animation], { id, soundTimings: [], flashTimings: [] });
    const viewport = gl.viewport, sizes = new Set(); let inHdr = false;
    const layer = Sprite_Animation.SceneLayer, drawHdr = layer.drawHdr, out = { revision: RPG_REACTOR_RUNTIME_REVISION, rows: [] }; let drawn = 0;
    layer.drawHdr = function(renderer) { const view = this.view(renderer), scale = 1 / Math.max(1, renderer.resolution || 1); drawn++; sizes.add(Math.round(view.vp.w * scale) + "x" + Math.round(view.vp.h * scale)); return drawHdr.apply(this, arguments); };
    // Read straight after the game's own render: an HDR effect is drawn once a frame, not again in a second one.
    const app = Graphics._app, render = app.render; let take = null;
    app.render = function(...a) { const r = render.apply(this, a); if (take) { const f = take; take = null; f(); } return r; };
    try {
        for (const ratio of args.ratios) for (const variant of ["stock", "before"]) {
            Graphics.canvasPixelRatio = () => ratio; Graphics._updateCanvas(); filters.forEach((f, i) => { f.resolution = variant === "before" ? 1 : was[i]; });
            { const t = performance.now() + 2500; while (performance.now() < t) await frame(); }
            sizes.clear(); drawn = 0; const limit = performance.now() + 15000; $gameTemp.requestAnimation([$gamePlayer], id);
            let sprite = null, active = false; const seen = [], shots = []; for (let i = 0; performance.now() < limit && !sprite?._started; i++) { await frame(); sprite = sprite || ss._animationSprites.at(-1); }
            for (const at of args.at) {
                for (let i = 0; performance.now() < limit && sprite._effectFrame < at && sprite._playing; i++) await frame();
                seen.push(+sprite._effectFrame.toFixed(1)); active = active || (sprite._hdrActive && sprite._effekseerInScene);
                const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight, p = new Uint8Array(w * h * 4); await new Promise(done => { take = () => { gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, p); done(); }; setTimeout(() => { take = null; done(); }, 2000); });
                if (args.out) shots.push(() => { const c = document.createElement("canvas"), cw = 800 * ratio, ch = 600 * ratio, x0 = Math.round($gamePlayer.screenX() * ratio - cw / 2), y0 = Math.round(($gamePlayer.screenY() - 24) * ratio - ch / 2); c.width = cw; c.height = ch; const g = c.getContext("2d"), im = g.createImageData(cw, ch);
                    for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) { const sx = x + x0, sy = y + y0; if (sx < 0 || sy < 0 || sx >= w || sy >= h) continue; const s = ((h - 1 - sy) * w + sx) * 4, d = (y * cw + x) * 4; for (let k = 0; k < 3; k++) im.data[d + k] = p[s + k]; im.data[d + 3] = 255; }
                    g.putImageData(im, 0, 0); fs.writeFileSync(path.join(args.out, "hdr-" + ratio + "x-" + variant + "-" + at + ".png"), Buffer.from(c.toDataURL("image/png").split(",")[1], "base64")); });
            }
            shots.forEach(save => save());
            out.rows.push({ ratio, variant, hdrInScene: active, frames: seen, draws: drawn, lightBuffer: [...sizes] });
            for (let i = 0; performance.now() < limit && ss._animationSprites.length; i++) await frame();
        }
    } finally { app.render = render; Graphics.canvasPixelRatio = ratioWas; Graphics._updateCanvas(); layer.drawHdr = drawHdr; filters.forEach((f, i) => { f.resolution = was[i]; }); $dataAnimations.length = id; }
    return out;
})()
