(async () => {
    // With `bench.cjs --crowd`: which crowd is really in the picture for each state of BenchCrowd.forge. For each
    // state, after six seconds: the villagers' models that are loaded and in the scene, by model, with their triangles.
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const count = () => {
        const out = {};
        for (const holder of SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()) {
            const c = holder.character, o = holder.object;
            if (!c || !c.event || typeof c.event !== "function" || !c.event() || c.event().name !== "Villager") continue;
            const name = String(holder.spec).split("/").pop().replace(/\.glb.*$/, "").slice(0, 40);
            const row = out[name] || (out[name] = { holders: 0, loaded: 0, inScene: 0, visible: 0, erased: 0, triangles: 0 });
            row.holders++; if (c._erased) row.erased++;
            if (!o) continue;
            row.loaded++; if (o.parent) row.inScene++; if (o.parent && o.visible) row.visible++;
            let tris = 0; o.traverse(m => { if (m.isMesh && m.geometry) tris += (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3; });
            row.triangles += Math.round(tris);
        }
        return out;
    };
    const states = {};
    for (const on of [false, true, false]) { BenchCrowd.forge = on; await wait(6000); states[(on ? "forge on" : "forge off") + (states[on ? "forge on" : "forge off"] ? " (again)" : "")] = count(); }
    return { states };
})()
