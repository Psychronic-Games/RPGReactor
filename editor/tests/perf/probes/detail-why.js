(async () => {
    // Why a character's meshes take, or do not take, distance levels (Reactor3D.GeometryDetail): each mesh of the
    // bench crowd's first villager (or of the party's Builder characters), with the rule that turns it away.
    const D = Reactor3D.GeometryDetail, holders = [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()];
    const pick = holders.find(h => h.object && h.character && h.character.event && h.character.event() && h.character.event().name === "Villager")
        || holders.find(h => h.object && h.object.userData && h.object.userData.animated);
    if (!pick) return { error: "no character" };
    const rows = [];
    pick.object.traverse(o => {
        if (!o.isMesh) return;
        const g = o.geometry, m = o.material, morphs = g.morphAttributes ? Object.values(g.morphAttributes).reduce((n, list) => n + (list ? list.length : 0), 0) : 0;
        const why = [];
        if (!(g.index && g.index.count >= (o.isSkinnedMesh ? D.SKINNED_MIN_INDICES : D.MIN_INDICES))) why.push("under " + (o.isSkinnedMesh ? D.SKINNED_MIN_INDICES : D.MIN_INDICES) / 3 + " triangles");
        if (g.groups.length) why.push("groups " + g.groups.length);
        if (!(m && m.isMeshBasicMaterial)) why.push("material " + (m && m.type));
        if (m && !m.__reactorModel) why.push("not a model material");
        if (m && m.transparent) why.push("transparent");
        if (m && m.alphaTest) why.push("alphaTest");
        if (m && m.envMap) why.push("envMap");
        if (!(g.attributes.position.array instanceof Float32Array)) why.push("position " + g.attributes.position.array.constructor.name);
        if (g.attributes.position.isInterleavedBufferAttribute) why.push("interleaved");
        if (morphs) why.push("morphs " + morphs);
        for (const k in g.attributes) if (!D.detailAttribute(k, !!o.isSkinnedMesh)) why.push("attribute " + k);
        rows.push({ name: o.name || (o.parent && o.parent.name) || "", tris: g.index ? g.index.count / 3 : 0, skinned: !!o.isSkinnedMesh, eligible: D.eligible(o), why: why.join(", ") });
    });
    rows.sort((a, b) => b.tris - a.tris);
    return { character: pick.character.event ? pick.character.event().name : "", wanted: D.wanted(Reactor3D.viewport().scene()), tier: Reactor3D.tier(), rows };
})()
