(async () => {
    // Shader errors after a change to a shared shader: every material of the 3D view built again, and what the
    // console says while they compile. Also what the level cut holds this frame.
    const frame = () => new Promise(res => requestAnimationFrame(res)), errors = [], was = console.error;
    console.error = function() { errors.push([...arguments].map(String).join(" ").slice(0, 400)); return was.apply(this, arguments); };
    try {
        for (let i = 0; i < 60; i++) await frame();
        const v = Reactor3D.viewport(), r = v._renderer;
        let materials = 0;
        const root = v._scene || (Reactor3D.Neighbors.live && Reactor3D.Neighbors.live.scene && Reactor3D.Neighbors.live.scene._scene);
        if (root) root.traverse(o => { for (const m of [o.material].flat().filter(Boolean)) { m.needsUpdate = true; materials++; } });
        for (let i = 0; i < 60; i++) await frame();
        const cut = Reactor3D.Levels.cut;
        const failed = (r.info.programs || []).filter(q => q.diagnostics && !q.diagnostics.runnable).map(q => ({ name: q.name, vertex: String(q.diagnostics.vertexShader && q.diagnostics.vertexShader.log).slice(0, 300), fragment: String(q.diagnostics.fragmentShader && q.diagnostics.fragmentShader.log).slice(0, 600), program: String(q.diagnostics.programLog).slice(0, 300) }));
        return { failed, materials, programs: r.info.programs ? r.info.programs.length : null, errors,
            room: cut ? Array.from(cut.rrLvlRoom.value) : null, rock: cut ? Array.from(cut.rrLvlRock.value) : null, lost: r.getContext().isContextLost() };
    } finally { console.error = was; }
})()
