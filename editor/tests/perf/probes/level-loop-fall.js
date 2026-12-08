(async () => {
    // A fall without end (owner, 2026-12-07): the Reactor room (map 1) has the High Lake (12) both over it and under
    // it, the Lake's opening leads down to the room again. Stepped into the room's opening, the party fell through
    // a few times, "then gets out of sync" and hit the ground. At each crossing and every few frames: the map, the
    // place, the height, the speed, whether the crossing was without a break, and what stands built over and under.
    // Run on the Reactor room (`--maps=1,23,24`).
    const a = Object.assign({ frames: 2400, every: 20, seconds: 240, from: [23, 24], dir: 6 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const p = $gamePlayer, R = Reactor3D, N = R.Neighbors, L = R.Levels, out = { log: [], crossings: [] };
    const bodies = () => L && L.bodies ? Object.keys(L.bodies).map(s => s + ":" + L.bodies[s].mapId + (L.bodies[s].stage ? "(stage " + L.bodies[s].stage + ")" : "") + (L.bodies[s].played ? "(played)" : "")).join(" ") : "";
    const rec = id => { const r = N && N.records && N.records.get(id); return r ? r.state : "-"; };
    const row = label => ({ label, f: Graphics.frameCount, map: $gameMap.mapId(), x: +p._realX.toFixed(2), y: +p._realY.toFixed(2),
        alt: Number.isFinite(p._reactorAlt) ? +p._reactorAlt.toFixed(2) : null, ground: Number.isFinite(p._reactorGround) ? +p._reactorGround.toFixed(2) : null,
        vz: Number.isFinite(p._reactorVz) ? +p._reactorVz.toFixed(3) : null, peak: Number.isFinite(p._reactorPeak) ? +p._reactorPeak.toFixed(1) : null,
        moving: p.isMoving(), transferring: p.isTransferring(), bodies: bodies(), rec1: rec(1), rec12: rec(12),
        ready: N ? [N.ready("below"), N.ready("above")] : null, hp: $gameParty.leader() ? $gameParty.leader().hp : null });
    // Each crossing as it is reserved: whole or with a fade.
    const leave = Game_Player.prototype.leaveByLevel;
    Game_Player.prototype.leaveByLevel = function() {
        const ok = leave.apply(this, arguments);
        if (ok && this === p) out.crossings.push(Object.assign(row("cross"), { to: this._newMapId, newX: this._newX, newY: this._newY, arrive: Object.assign({}, this._levelArrival) }));
        return ok;
    };
    // `fade`: no map stands built over or under, so every crossing goes with a fade (the fall goes on under it).
    if (a.fade && L) L.enabled = false;
    // `slow`: the map over or under is built a part every `slow` frames, not every frame (a weak computer), so a
    // crossing has to wait for it: the longest wait, in frames, is `waited`.
    const stage = N.stage;
    let calls = 0;
    if (a.slow > 1) N.stage = function() { return ++calls % a.slow ? undefined : stage.apply(this, arguments); };
    out.waited = 0;
    const watch = () => { if (p._levelWait > out.waited) out.waited = p._levelWait; };
    // (The ladder up to the Lake stands in the middle of the opening: walked in from its side, past it.)
    p.locate(a.from[0], a.from[1]);
    for (let i = 0; i < 90; i++) await frame();
    out.ladders = [];
    for (let y = 23; y < 26; y++) for (let x = 24; x < 27; x++) if (R.ladderAt && R.ladderAt($dataMap, x, y)) out.ladders.push([x, y]);
    // `rebuild`: the map under is taken down as the party steps in, so the first crossing has to wait for it.
    if (a.rebuild && L && L.bodies && L.bodies.below) L.remove("below");
    out.start = row("start");
    p.setDirection(a.dir);
    p.moveStraight(a.dir);
    const t0 = Date.now();
    let lastMap = $gameMap.mapId();
    try {
        for (let i = 0; i < a.frames && Date.now() - t0 < a.seconds * 1000; i++) {
            await frame();
            watch();
            const m = $gameMap.mapId();
            if (m !== lastMap || i % a.every === 0) out.log.push(row(m !== lastMap ? "map" : ""));
            lastMap = m;
            if ($gameTemp._reactorFatalFall || SceneManager._scene instanceof Scene_Gameover) { out.log.push(row("dead")); break; }
            if (!p.isTransferring() && !Number.isFinite(p._reactorAlt) && i > 60 && !p.isMoving()) { out.log.push(row("landed")); break; }
        }
    } finally { Game_Player.prototype.leaveByLevel = leave; N.stage = stage; }
    out.end = row("end");
    out.seconds = (Date.now() - t0) / 1000;
    return out;
})()
