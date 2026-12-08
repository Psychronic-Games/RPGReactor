(async () => {
    // Hendrix 3D Light and Shadow's tile objects in one cell (owner, 2026-12-06: two trees sharing a cell, one cut by
    // the other): which of the cell's layers the plugin lifted out of the tilemap (`_h3dLifted.flags`), what the
    // tilemap reads there, and pictures with the tilemap's upper layer hidden and shown (`__probeArgs.shots`).
    const a = Object.assign({ cell: [18, 16], shots: "" }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    for (let i = 0; i < 200; i++) await frame();
    const tilemap = SceneManager._scene._spriteset._tilemap, lifted = tilemap._h3dLifted, [x, y] = a.cell;
    const flag = z => lifted ? lifted.flags[z * lifted.width * lifted.height + y * lifted.width + x] : null;
    const out = { cell: a.cell, data: [0, 1, 2, 3].map(z => $gameMap.tileId(x, y, z)), read: [0, 1, 2, 3].map(z => tilemap._readMapData(x, y, z)),
        lifted: lifted ? [0, 1, 2, 3].map(flag) : "no _h3dLifted", liftedKeys: lifted ? Object.keys(lifted) : null,
        layers: Object.keys(tilemap).filter(k => /^_h3d/.test(k)) };
    if (a.shots) {
        const fs = require("fs"), path = require("path");
        const shot = async name => { for (let i = 0; i < 4; i++) await frame(); const url = document.querySelector("canvas").toDataURL("image/png"); fs.writeFileSync(path.join(a.shots, name + ".png"), Buffer.from(url.split(",")[1], "base64")); };
        await shot("cell-all");
        tilemap._upperLayer.visible = false; await shot("cell-no-upper"); tilemap._upperLayer.visible = true;
        tilemap._lowerLayer.visible = false; await shot("cell-no-lower"); tilemap._lowerLayer.visible = true;
    }
    return out;
})()
