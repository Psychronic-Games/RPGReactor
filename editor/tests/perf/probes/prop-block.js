(async () => {
    // A placed prop's blocking against its drawn mesh: for each prop named in `__probeArgs.ids` (event ids of the props,
    // Reactor3D.PROP_EVENT_BASE + prop id), the tiles round it the game blocks (eventModelContains) and the tiles whose
    // centre the drawn mesh covers from above (its triangles in world space, x and z), as rows of characters.
    const a = Object.assign({ ids: [2, 3, 4], reach: 4 }, globalThis.__probeArgs || {});
    const base = Reactor3D.PROP_EVENT_BASE || 10000, out = {};
    const holders = [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()];
    for (const id of a.ids) {
        const event = $gameMap.event(base + id);
        const holder = holders.find(h => h.character === event);
        if (!event || !holder || !holder.object) { out[id] = "missing"; continue; }
        const foot = Reactor3D.eventModelFootprint(event);
        // Where the world puts the event's own place: the offset from its tile to world x and z, read off the holder's root.
        const off = { x: holder.object.position.x - event._realX, z: holder.object.position.z - event._realY };
        const covered = new Set();
        const v = new THREE.Vector3(), tri = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
        holder.object.updateMatrixWorld(true);
        holder.object.traverse(o => {
            if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
            const pos = o.geometry.attributes.position, idx = o.geometry.index;
            const n = idx ? idx.count : pos.count;
            for (let i = 0; i < n; i += 3) {
                for (let k = 0; k < 3; k++) tri[k].fromBufferAttribute(pos, idx ? idx.getX(i + k) : i + k).applyMatrix4(o.matrixWorld);
                // Each corner's tile, and the middle's: enough to see which tiles the mesh stands over.
                for (const p of [tri[0], tri[1], tri[2], v.copy(tri[0]).add(tri[1]).add(tri[2]).multiplyScalar(1 / 3)]) covered.add(Math.round(p.x - off.x) + "," + Math.round(p.z - off.z));
            }
        });
        const cx = Math.round(event._realX), cy = Math.round(event._realY), rows = [];
        for (let y = cy - a.reach; y <= cy + a.reach; y++) {
            let row = "";
            for (let x = cx - a.reach; x <= cx + a.reach; x++) {
                const blocks = Reactor3D.eventModelContains(event, foot, x, y), drawn = covered.has(x + "," + y);
                row += x === cx && y === cy ? (blocks ? "@" : "o") : blocks && drawn ? "#" : blocks ? "B" : drawn ? "D" : ".";
            }
            rows.push(row);
        }
        const box = new THREE.Box3().setFromObject(holder.object);
        // The drawn mesh's reach from the event's place, in tiles (west, east, north, south), and the footprint's own.
        const reachOf = { west: +(event._realX + off.x - box.min.x).toFixed(2), east: +(box.max.x - event._realX - off.x).toFixed(2),
            north: +(event._realY + off.z - box.min.z).toFixed(2), south: +(box.max.z - event._realY - off.z).toFixed(2) };
        const mask = foot.mask;
        out[id + "-reach"] = { drawn: reachOf, mask: mask ? { minX: +mask.minX.toFixed(2), maxX: +mask.maxX.toFixed(2), minZ: +mask.minZ.toFixed(2), maxZ: +mask.maxZ.toFixed(2) } : null, rawX: +foot.rawX.toFixed(2), rawZ: +foot.rawZ.toFixed(2) };
        out[id] = { offset: [+off.x.toFixed(3), +off.z.toFixed(3)], at: [event._realX, event._realY], direction: event.direction(), yaw: +foot.yaw.toFixed(3), rows };
    }
    return out;
})()
