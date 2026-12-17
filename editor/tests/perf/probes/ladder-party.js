(async () => {
    // The party up a one-tile ladder (owner, 2026-12-16: "my whole squad climbs at the same time, will clip through
    // each other, and sometimes climb the ladder faster than the main player"). The Reactor room's alcove ladder
    // stands at (2, 8) against the wall at (1, 8), climbed walking west. Run from east of the alcove:
    //   bench.cjs --probe=ladder-party --maps=1,6,8 --probe-args='{"up":700,"rest":300,"every":6}'
    // Every few frames each member's cell, height and hold; `crowded` lists each frame two members hold one ladder
    // closer than a body length (ReactorPhysics.LADDER_GAP), `above` each frame a follower climbs over the player.
    // `seq`: [[key ("left", "right", "up", "down" or ""), frames], ...] in place of `up` frames of "left" then `rest`.
    const a = Object.assign({ up: 700, rest: 300, every: 6, x: 6, y: 8 }, globalThis.__probeArgs || {});
    const seq = a.seq || [["left", a.up], ["", a.rest]];
    const ways = { down: 2, left: 4, right: 6, up: 8 };
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, P = ReactorPhysics;
    const want = { held: [] };
    const update = Input.update;
    Input.update = function() {
        update.apply(this, arguments);
        for (const k of ["down", "left", "right", "up"]) this._currentState[k] = want.held.includes(k);
        const d = ways[want.held[0]] || 0;
        this._dir4 = d; this._dir8 = d;
    };
    const moveByInput = Game_Player.prototype.moveByInput;
    Game_Player.prototype.moveByInput = function() {
        const d = ways[want.held[0]];
        if (d && !this.isMoving() && this.canMove()) this.executeMove(d);
    };
    // The party gathered at the start, the leader facing the alcove.
    p.locate(a.x, a.y); p.setDirection(4);
    for (const f of p.followers()._data) f.locate(a.x, a.y);
    await wait(90);
    const members = () => [p].concat(p.followers()._data.filter(c => c.isVisible()));
    const altOf = c => Number.isFinite(c._reactorAlt) ? c._reactorAlt : (Number(c._reactorGround) || 0);
    const out = { gap: P.LADDER_GAP, speed: P.LADDER_SPEED, ladder: Reactor3D.ladderAt($dataMap, 2, 8), crowded: [], above: [], log: [] };
    let f = 0;
    const look = () => {
        const all = members();
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
            const m = all[i], n = all[j];
            if (m.x !== n.x || m.y !== n.y || !Reactor3D.ladderAt($dataMap, m.x, m.y)) continue;
            if (!(m._reactorOnLadder || n._reactorOnLadder)) continue;
            const apart = Math.abs(altOf(m) - altOf(n));
            if (apart < P.LADDER_GAP - 0.05) out.crowded.push([f, i, j, +apart.toFixed(2)]);
        }
        const lead = altOf(p);
        all.slice(1).forEach((c, i) => { if (c._reactorOnLadder && altOf(c) > lead + 0.05) out.above.push([f, i + 1, +altOf(c).toFixed(2), +lead.toFixed(2)]); });
        // Every member in the log, a follower queued for the ladder (out of sight) marked Q.
        if (f % a.every === 0) out.log.push([f, "m" + $gameMap.mapId()].concat([p].concat(p.followers()._data).map(c => c._rrLadderQueue ? "Q" : `${c.x},${c.y}@${altOf(c).toFixed(2)}${c._reactorOnLadder ? "L" : ""}${c.isMoving() ? "m" : ""}`)));
    };
    for (const [key, frames] of seq) {
        want.held = key ? [key] : [];
        for (let i = 0; i < frames; i++, f++) { await frame(); look(); }
    }
    want.held = [];
    out.crowdedFrames = new Set(out.crowded.map(r => r[0])).size;
    out.aboveFrames = new Set(out.above.map(r => r[0])).size;
    out.crowded = out.crowded.slice(0, 30);
    out.above = out.above.slice(0, 30);
    Input.update = update;
    Game_Player.prototype.moveByInput = moveByInput;
    return out;
})()
