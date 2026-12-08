(async () => {
    // Custom openings in play (owner, 2026-12-07: "custom openings", and the Stargate Gun to make them). On the Reactor
    // room (`--maps=1,23,24`): the gun fired both ways (its ends where the shots met walls), walked into one end and out
    // of the other; then a floor opening under a ceiling opening of the same tiles, a fall without end on one map.
    const a = Object.assign({ fall: 20 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res)), wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, O = Reactor3D.Openings, out = {};
    const at = () => ({ map: $gameMap.mapId(), x: p.x, y: p.y, d: p.direction(), alt: Number.isFinite(p._reactorAlt) ? +p._reactorAlt.toFixed(2) : null, vz: +(Number(p._reactorVz) || 0).toFixed(3), hp: $gameParty.leader().hp });
    await wait(60);
    // The gun, carried by the leader (a weapon made here: the Demo's own is given in its room).
    const gun = { id: $dataWeapons.length, name: "Stargate Gun", rrOpeningGun: true, note: "", traits: [], params: [0, 0, 0, 0, 0, 0, 0, 0], etypeId: 1, wtypeId: 13, iconIndex: 100, price: 0, description: "", animationId: 0 };
    $dataWeapons.push(gun);
    const leader = $gameParty.leader();
    leader._equips[0].setObject(gun);
    out.carried = !!p.openingGun();
    p.setDirection(2); out.fromA = at(); out.firedA = p.fireOpeningGun("a");
    p.setDirection(8); out.firedB = p.fireOpeningGun("b");
    out.ends = JSON.parse(JSON.stringify(O.gunEnds()));
    await wait(10);
    out.drawn = O.group ? O.group.children.map(m => m.name + " " + [m.position.x, m.position.y, m.position.z].map(v => +v.toFixed(2)).join(",")) : null;
    // Into the blue end: stood on its tile, a step into its wall.
    const A = out.ends.a, B = out.ends.b;
    if (A && B) {
        p.locate(A.x, A.y); p.setDirection({ north: 8, east: 6, south: 2, west: 4 }[A.side]);
        await wait(5);
        p.moveStraight(p.direction());
        await wait(30);
        out.afterWalk = at();
        out.expected = { x: B.x, y: B.y, d: { north: 2, east: 4, south: 8, west: 6 }[B.side] };
    }
    // A floor opening under a ceiling opening: down through the floor, out of the ceiling, and down again.
    const opened = () => { $gameSystem._rrGunOpenings = { a: { map: 1, x: 23, y: 24, z: 0, side: "floor", w: 1, h: 1 }, b: { map: 1, x: 23, y: 24, side: "ceiling", w: 1, h: 1 } }; O.version++; };
    // (Stood on its tile when it opens: the floor goes from under the party.)
    p.locate(23, 24);
    await wait(20);
    opened();
    const crossed = O.stats.crossed, log = [];
    const t0 = Date.now();
    while (Date.now() - t0 < a.fall * 1000) { await frame(); if (log.length < 400 && Graphics.frameCount % 15 === 0) log.push(at()); if ($gameTemp._reactorFatalFall) break; }
    out.fall = { crossings: O.stats.crossed - crossed, end: at(), dead: !!$gameTemp._reactorFatalFall, sample: log.filter((_, i) => i % 20 === 0) };
    return out;
})()
