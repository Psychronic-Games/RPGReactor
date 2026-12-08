(async () => {
    // Walk the player into a prop from one side and see where it stops: `__probeArgs` { id (prop id), from [x, y], dir
    // (2 4 6 8) }. Reports where the player stood, and the prop's mesh nearest it at body height (0.1 to 1.8 tiles up)
    // within the player's row: how far into the drawn model the body went.
    const a = Object.assign({ id: 2, from: [16, 23], dir: 6 }, globalThis.__probeArgs || {});
    const base = Reactor3D.PROP_EVENT_BASE || 10000, event = $gameMap.event(base + a.id), p = $gamePlayer;
    const holder = [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()].find(h => h.character === event);
    for (const f of p._followers._data) f.setTransparent(true);
    p.locate(a.from[0], a.from[1]); p.setDirection(a.dir);
    const frame = () => new Promise(r => requestAnimationFrame(r));
    for (let i = 0; i < 30; i++) await frame();
    const path = [];
    for (let step = 0; step < 8; step++) {
        const before = [p.x, p.y];
        p.moveStraight(a.dir);
        for (let i = 0; i < 30; i++) await frame();
        path.push([p.x, p.y, p._realX, p._realY]);
        if (p.x === before[0] && p.y === before[1]) break;
    }
    // The mesh at body height in the player's row (world: tile + 0.5).
    const ground = Number.isFinite(p._reactorGround) ? p._reactorGround : 0;
    let near = null;
    const v = new THREE.Vector3(), ox = holder.object.position.x - event._realX, oz = holder.object.position.z - event._realY;
    holder.object.updateMatrixWorld(true);
    holder.object.traverse(o => {
        if (!o.isMesh) return;
        const pos = o.geometry.attributes.position;
        for (let i = 0; i < pos.count; i++) {
            v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
            const tx = v.x - ox, ty = v.z - oz, up = v.y - ground;
            const horizontal = a.dir === 4 || a.dir === 6;
            if (up < 0.1 || up > 1.8) continue;
            if (horizontal ? Math.abs(ty - p._realY) > 0.34 : Math.abs(tx - p._realX) > 0.34) continue;
            const d = horizontal ? Math.abs(tx - p._realX) : Math.abs(ty - p._realY);
            if (near === null || d < near.d) near = { d: +d.toFixed(3), at: [+tx.toFixed(2), +ty.toFixed(2), +up.toFixed(2)] };
        }
    });
    if (a.shot) {
        for (let i = 0; i < 20; i++) await frame();
        const url = document.querySelector("canvas").toDataURL("image/png");
        require("fs").writeFileSync(a.shot, Buffer.from(url.split(",")[1], "base64"));
    }
    return { prop: a.id, propAt: [event._realX, event._realY], stoodAt: [p._realX, p._realY], path, nearestMeshAtBodyHeight: near, bodyRadius: Reactor3D.COLLISION_BODY_RADIUS };
})()
