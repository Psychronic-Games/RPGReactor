// Run with bench.cjs --maps="1,22,25" --probe=room-effect-balance.
// A real Battle Room on the Demo: one animation cast again and again on one battler. Counts the GL textures alive
// (made less deleted) after each ten casts, with and without giving the cast's effect back (the control), and casts
// cancelled while they load. Then how many animations play and end.
(async () => {
    const args = Object.assign({ map: 3, troop: 2, animations: [3, 8], casts: 30 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(requestAnimationFrame), until = async (f, n = 3600) => { for (let i = 0; i < n; i++) { if (f()) return true; await frame(); } return false; };
    // The Demo's own room for that troop, or one on the map named, made as the editor makes it.
    const settings = ReactorBattlePresentation.settings, had = settings.troops;
    if (settings.troops?.[args.troop]?.type !== "room") {
        const mapData = await (await fetch("data/Map" + String(args.map).padStart(3, "0") + ".json")).json();
        settings.troops = Object.assign({}, had, { [args.troop]: Object.assign(ReactorBattleData.room(mapData), { type: "room", mapId: args.map }) });
    }
    const out = { revision: RPG_REACTOR_RUNTIME_REVISION, gpu: Graphics.gpuDescription, errors: [] };
    const heard = e => out.errors.push(String(e.message || e.reason)); addEventListener("error", heard); addEventListener("unhandledrejection", heard);
    BattleManager.setup(args.troop, true, false); SceneManager.push(Scene_Battle);
    if (!await until(() => SceneManager._scene?._spriteset?._reactorRoom)) return Object.assign(out, { failed: "no Battle Room started" });
    const room = SceneManager._scene._spriteset._reactorRoom; await until(() => false, 240);
    let made = 0, worst = 0, lastFrame = 0; const watch = t => { if (lastFrame) worst = Math.max(worst, t - lastFrame); lastFrame = t; if (watch.on) requestAnimationFrame(watch); }; watch.on = true; requestAnimationFrame(watch);
    const gl = room.renderer.getContext(), alive = { textures: 0, buffers: 0, programs: 0 }, undo = [];
    for (const [kind, name] of [["textures", "Texture"], ["buffers", "Buffer"], ["programs", "Program"]]) for (const [verb, step] of [["create", 1], ["delete", -1]]) {
        const key = verb + name, f = gl[key]; gl[key] = function(object) { if (key === "createTexture") made++; if (step > 0 || object) alive[kind] += step; return f.apply(this, arguments); }; undo.push(() => { delete gl[key]; });
    }
    const key = [...room.models.keys(), ...room.billboards.keys()].find(k => k.startsWith("enemy:"));
    Object.assign(out, { key, sharedContext: !!room.view });
    const cast = async (id, cancel) => { const ticket = room.playAnimation(key, id); if (!ticket) return "refused"; if (cancel) { ticket.cancel(); return "cancelled"; } const t = performance.now(); let started = false; await until(() => { const play = [...room.effectPlays.values()].pop(); started = started || !!play?.started; return !ticket.isPlaying(); }, 900); return started ? "played " + Math.round((performance.now() - t) / 100) / 10 + " s" : "ended unstarted"; };
    const runs = [];
    for (const mode of ["kept", "given back", "cancelled"]) {
        const original = room.queueEffect;
        if (mode === "kept") room.queueEffect = function(id) { const made = original.apply(this, arguments), play = this.effectPlays.get(id); if (play) play.releaseNative = () => {}; return made; };
        for (const id of args.animations) {
            await cast(id); await until(() => false, 30);
            const before = Object.assign({}, alive), row = { mode, animation: id, textures: [], buffers: [] }; let last; made = worst = 0;
            for (let i = 1; i <= args.casts; i++) { last = await cast(id, mode === "cancelled"); if (mode === "cancelled") await until(() => false, 4); if (i % 10 === 0) { await until(() => false, 20); row.textures.push(alive.textures - before.textures); row.buffers.push(alive.buffers - before.buffers); } }
            row.last = last; row.texturesMade = made; row.worstGapMs = +worst.toFixed(1); row.leftOver = room.effectPlays.size; runs.push(row);
        }
        delete room.queueEffect;
    }
    watch.on = false; undo.forEach(f => f()); out.runs = runs; settings.troops = had;
    removeEventListener("error", heard); removeEventListener("unhandledrejection", heard);
    return out;
})()
