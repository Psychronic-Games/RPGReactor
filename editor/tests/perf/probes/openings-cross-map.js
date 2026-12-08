(async () => {
    // The Stargate Gun's two ends on two maps (owner, 2026-12-07: "creating openings from one map to another"): the
    // blue end on the Reactor room's west wall, the orange one in the floor of the High Lake (12); walked into the
    // blue, the party comes up out of the Lake's floor; fallen back into it, out of the room's wall. Run on the
    // Reactor room (`--maps=1,1,46`).
    const frame = () => new Promise(res => requestAnimationFrame(res)), wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, O = Reactor3D.Openings, out = { steps: [] };
    const at = label => out.steps.push({ label, map: $gameMap.mapId(), x: p.x, y: p.y, d: p.direction(), alt: Number.isFinite(p._reactorAlt) ? +p._reactorAlt.toFixed(2) : null, vz: +(Number(p._reactorVz) || 0).toFixed(3), hp: $gameParty.leader().hp });
    await wait(60);
    // The darkest the screen fades while it goes (0: none), and the worlds taken over without a break.
    out.fade = 0;
    const watchFade = () => { const scene = SceneManager._scene; if (scene && Number.isFinite(scene._fadeOpacity)) out.fade = Math.max(out.fade, scene._fadeOpacity); };
    const t00 = Date.now();
    const fadeTimer = setInterval(watchFade, 5);
    $gameSystem._rrGunOpenings = { a: { map: 1, x: 0, y: 46, z: 0, side: "west", w: 1, h: 3.5 }, b: { map: 12, x: 60, y: 60, side: "floor", w: 1, h: 1 } };
    O.version++;
    await wait(10);
    p.locate(0, 46);
    // The Lake built unseen first (`Openings.ready`), as a player walking to the opening gives it time to be.
    // (`rush`: gone in at once, before it stands built: the party waits at the opening for it.)
    const rush = !!(globalThis.__probeArgs && globalThis.__probeArgs.rush);
    for (let i = 0; i < 3000 && !rush && !(O.ready && O.ready(12)); i++) await frame();
    out.readyAtStart = !!(O.ready && O.ready(12));
    out.readyAfter = (Date.now() - t00) / 1000;
    await wait(10);
    at("before");
    p.moveStraight(4);
    for (let i = 0; i < 900 && !($gameMap.mapId() === 12 && SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()); i++) await frame();
    at("arrived");
    out.arrivedAfter = (Date.now() - t00) / 1000;
    const t0 = Date.now();
    let last = "";
    while (Date.now() - t0 < 20000 && $gameMap.mapId() === 12) {
        await frame();
        const now = [p.x, p.y, Number(p._reactorAlt).toFixed(1), $gameMap.mapId()].join(",");
        if (now !== last) { at("lake"); last = now; }
    }
    out.lakeSeconds = (Date.now() - t0) / 1000;
    for (let i = 0; i < 900 && !($gameMap.mapId() === 1 && SceneManager._scene instanceof Scene_Map && SceneManager._scene.isActive()); i++) await frame();
    await wait(30);
    at("back");
    out.crossed = O.stats.crossed;
    out.adopted = O.stats.adopted || 0;
    clearInterval(fadeTimer);
    return out;
})()
