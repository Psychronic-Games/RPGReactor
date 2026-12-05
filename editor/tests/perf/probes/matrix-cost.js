(async () => {
    // What scene.updateMatrixWorld() costs a frame, who still recomposes a matrix each frame, and the most that
    // freezing the still parts could save: timed as it is, with every still part's matrices frozen, and with the
    // still parts not walked at all.
    const scene = Reactor3D.viewport().scene();
    const label = o => o.name || o.type;
    const parts = [];
    for (const child of scene.children) {
        let n = 0, auto = 0, meshes = 0; child.traverse(o => { n++; if (o.matrixAutoUpdate) auto++; if (o.isMesh) meshes++; });
        parts.push({ part: label(child), objects: n, composing: auto, meshes, rootAuto: child.matrixAutoUpdate });
        if (n > 150) { const by = new Map(); for (const g of child.children) { let gn = 0, ga = 0; g.traverse(o => { gn++; if (o.matrixAutoUpdate) ga++; });
            const k = label(child) + " > " + label(g).replace(/[0-9_,:.-]+/g, "#").slice(0, 28), row = by.get(k) || { part: k, groups: 0, objects: 0, composing: 0 }; row.groups++; row.objects += gn; row.composing += ga; by.set(k, row); }
            parts.push(...[...by.values()].sort((a, b) => b.objects - a.objects).slice(0, 6)); }
    }
    parts.sort((a, b) => b.objects - a.objects);
    const time = (fn, reps) => { const runs = []; for (let r = 0; r < 7; r++) { const t = performance.now(); for (let i = 0; i < reps; i++) fn(); runs.push((performance.now() - t) / reps); } runs.sort((a, b) => a - b); return +runs[3].toFixed(4); };
    const walk = () => scene.updateMatrixWorld();
    const asIs = time(walk, 60);
    // Still parts: every child of the scene but the characters' models.
    const still = scene.children.filter(c => c.name !== "character-models");
    const frozen = []; for (const c of still) c.traverse(o => { if (o.matrixAutoUpdate) { frozen.push(o); o.updateMatrix(); o.matrixAutoUpdate = false; } });
    scene.updateMatrixWorld(true);
    const stillFrozen = time(walk, 60);
    const own = still.map(c => [c, Object.prototype.hasOwnProperty.call(c, "updateMatrixWorld") ? c.updateMatrixWorld : null]);
    for (const c of still) c.updateMatrixWorld = function() {};
    const stillSkipped = time(walk, 60);
    for (const [c, f] of own) { if (f) c.updateMatrixWorld = f; else delete c.updateMatrixWorld; }
    for (const o of frozen) o.matrixAutoUpdate = true;
    scene.updateMatrixWorld(true);
    const after = time(walk, 60);
    let total = 0, composing = 0; scene.traverse(o => { total++; if (o.matrixAutoUpdate) composing++; });
    return { calls: 0, skipped: 0, extra: { revision: globalThis.RPG_REACTOR_RUNTIME_REVISION, map: $gameMap.mapId(), objects: total, composing, frozenForTheTest: frozen.length,
        msPerWalk: { asIs, stillFrozen, stillSkipped, asIsAgain: after }, parts: parts.slice(0, 24) } };
})()
