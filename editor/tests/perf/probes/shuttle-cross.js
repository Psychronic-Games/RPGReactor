(async () => {
    // The shuttle flown straight over the Lake's west border into the Pass (maps 12 -> 11): each frame round the
    // crossing, how long it took, the shuttle's heading and place, and the camera's place and look as seen from the
    // shuttle. Flying straight none of these should jump when the map changes (owner, 2026-12-06: a hitch and a
    // turn of the steer at each crossing). Run on map 12 (`--maps=12,79,52`).
    const a = Object.assign({ identity: "0:3", from: 6, alt: 0, frames: 1400 }, globalThis.__probeArgs || {});
    const V = ReactorVehicles, frame = () => new Promise(res => requestAnimationFrame(res));
    const p = $gamePlayer, wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    // A row by the west border clear for the shuttle's length.
    let row = null;
    for (let d = 0; d < 60 && !row; d++) for (const y of [60 - d, 60 + d]) { let ok = y > 2 && y < $gameMap.height() - 3; for (let x = 0; ok && x <= a.from + 4; x++) ok = $gameMap.isPassable(x, y, 4); if (ok) { row = y; break; } }
    if (row == null) return { error: "no clear row" };
    V.moveTo(a.identity, $gameMap.mapId(), a.from + 2, row);
    p.locate(a.from + 3, row);
    await wait(90);
    const event = V.find(a.identity);
    if (!event) return { error: "no shuttle" };
    // `yaw`: the heading flown, in degrees (270 is due west).
    event._rrYaw = (a.yaw == null ? 270 : a.yaw) * Math.PI / 180;
    V.getOn(event, { instant: true });
    await wait(120);
    const R = Reactor3D, log = [];
    let last = performance.now(), crossedAt = -1;
    const cam = () => R.viewport().camera();
    for (let i = 0; i < a.frames; i++) {
        Input._currentState.up = true;
        if (a.alt && Input._currentState) Input._currentState.pageup = i < 60;
        await frame();
        const now = performance.now(), c = cam(), d = p._rrDrive || {};
        const dir = new THREE.Vector3(); c.getWorldDirection(dir);
        // The shuttle's place in the world: the map's tiles from the map played (the world moves with it at a crossing).
        const ride = V.ridden();
        const ey = ride && Number.isFinite(ride._rrYaw) ? +(ride._rrYaw * 180 / Math.PI).toFixed(2) : null;
        log.push({ ey, i, f: Graphics.frameCount, ms: +(now - last).toFixed(1), map: $gameMap.mapId(), x: +p._realX.toFixed(3), y: +p._realY.toFixed(3), alt: +(p._reactorAlt || 0).toFixed(2),
            yaw: +((d.yaw || 0) * 180 / Math.PI).toFixed(2), v: +(d.v || 0).toFixed(2), steer: +(ride && ride._rrSteer || 0).toFixed(3),
            cam: [c.position.x - (p._realX + 0.5), c.position.y, c.position.z - (p._realY + 0.5)].map(n => +n.toFixed(3)),
            look: [dir.x, dir.y, dir.z].map(n => +n.toFixed(4)) });
        last = now;
        if (crossedAt < 0 && $gameMap.mapId() !== 12) crossedAt = i;
        if (crossedAt >= 0 && i > crossedAt + 40) break;
    }
    Input._currentState.up = false;
    // The frames round the crossing, and the largest change of each kind outside them for comparison.
    const near = crossedAt >= 0 ? log.slice(Math.max(0, crossedAt - 12), crossedAt + 14) : log.slice(-20);
    const step = (q, r, k) => k === "cam" || k === "look" ? Math.max(...q[k].map((n, j) => Math.abs(n - r[k][j]))) : Math.abs(q[k] - r[k]);
    const before = crossedAt > 30 ? log.slice(crossedAt - 30, crossedAt - 2) : [];
    const most = {};
    for (const k of ["ms", "yaw", "steer", "cam", "look", "alt"]) { let m = 0; for (let j = 1; j < before.length; j++) m = Math.max(m, k === "ms" ? before[j].ms : step(before[j], before[j - 1], k)); most[k] = +m.toFixed(4); }
    // Where it slowed: each frame its speed or map changed, with the game's frame count (the game's own clock).
    const changes = [];
    for (let j = 1; j < log.length; j++) if (log[j].v !== log[j - 1].v || log[j].map !== log[j - 1].map) changes.push([log[j].i, log[j].f, log[j].map, log[j].x, log[j].v]);
    // The time the game's clock stood still round the crossing: from the last update on the map left to the first on the map entered.
    let stall = 0, longest = 0, from = -1;
    for (let j = Math.max(1, crossedAt - 200); j < Math.min(log.length, crossedAt + 30); j++) {
        if (log[j].f === log[j - 1].f) { if (from < 0) from = j - 1; } else if (from >= 0) { let t = 0; for (let k = from + 1; k <= j; k++) t += log[k].ms; longest = Math.max(longest, t); from = -1; }
    }
    const camJump = []; for (let j = crossedAt - 3; j < crossedAt + 8 && j < log.length; j++) if (j > 0) camJump.push(+Math.max(...log[j].cam.map((n, k) => Math.abs(n - log[j - 1].cam[k]))).toFixed(3));
    return { near: log.slice(Math.max(0, crossedAt - 4), crossedAt + 8), crossedAt, row, cruising: most, longestStallMs: +longest.toFixed(1), camStepRound: camJump, changes: changes.slice(-12) };
})()
