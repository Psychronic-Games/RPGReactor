(async () => {
    // A jump onto a ladder (owner, 2026-12-08: "if I jump to the ladder, I should be able to grab it"; it only
    // climbs from its foot). The Reactor room's wide ladder (24-26, 25, climbed facing south) stands in the floor's
    // opening to the map under it: the floor reaches it only from its sides (23,25 and 27,25). One trial a launch
    // (`{"trial": ...}`): a list of [frames, keys held, Jump pressed on the first of them], as the keys would be;
    // each few frames the place, the height, the speed, and whether it holds the ladder. Run on the Reactor room
    // (`--maps=1,27,25`).
    const trials = {
        // Walked onto its side at the foot, then up: what a climb is.
        walked: [[30, ["left"]], [90, ["down"]]],
        // Jump, then onto it sideways in the air, then the way into the rungs.
        jumpSide: [[2, ["left"], true], [40, ["left"]], [90, ["down"]]],
        // Jump with the way into the rungs held, then sideways onto it.
        jumpDownLeft: [[2, ["down"], true], [10, ["down"]], [30, ["left"]], [90, ["down"]]],
        // Jump sideways onto it, then the way into the rungs in the air: taken hold of, and climbed.
        jumpSideGrab: [[120, []], [2, ["left"], true], [14, ["left"]], [120, ["down"]]],
        // From the ladder's own foot, Jump with the way into the rungs held: caught at the top of the jump.
        jumpFootGrab: [[20, ["left"]], [2, ["down"], true], [150, ["down"]]],
        // Jump off the ladder high up, the way into the rungs still held: let go, not taken hold of again at once.
        pushOff: [[20, ["left"]], [120, ["down"]], [2, ["down"], true], [90, ["down"]]],
        // The party up the ladder: each follower's height, and how close two of it come on one cell.
        party: [[20, ["left"]], [400, ["down"]], [200, []]],
        // On its foot, Jump, the way into the rungs held.
        jumpAtFoot: [[30, ["left"]], [2, ["down"], true], [120, ["down"]]]
    };
    const a = Object.assign({ trial: "jumpSide", every: 3 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, out = { trial: a.trial, map: $gameMap.mapId(), start: [p.x, p.y] };
    out.ladders = [23, 24, 25, 26, 27].map(x => [x, Reactor3D.ladderAt($dataMap, x, 25)]);
    const keys = ["down", "left", "right", "up", "jump"];
    // The keys held this frame, set where the game reads them (after Input.update, which would clear them on a lost focus).
    const want = { held: [], jump: false };
    const update = Input.update;
    Input.update = function() {
        for (const k of keys) this._currentState[k] = want.held.includes(k) || (k === "jump" && want.jump);
        update.apply(this, arguments);
        for (const k of keys) this._currentState[k] = want.held.includes(k) || (k === "jump" && want.jump);
        if (want.jump) { this._latestButton = "jump"; this._pressedTime = 0; want.jump = false; }
        const d = want.held.includes("down") ? 2 : want.held.includes("left") ? 4 : want.held.includes("right") ? 6 : want.held.includes("up") ? 8 : 0;
        this._dir4 = d; this._dir8 = d;
    };
    const release = () => { want.held = []; };
    // The view's own keys (third person reads the keyboard itself): a held way is the step moveByInput takes.
    const moveByInput = Game_Player.prototype.moveByInput;
    const ways = { down: 2, left: 4, right: 6, up: 8 };
    Game_Player.prototype.moveByInput = function() {
        const d = want.held.map(k => ways[k]).find(Boolean);
        if (d && !this.isMoving() && this.canMove()) this.executeMove(d);
    };
    const party = () => $gamePlayer.followers()._data.filter(c => c.isVisible()).map(c => [c.x, c.y, Number.isFinite(c._reactorAlt) ? +c._reactorAlt.toFixed(2) : null, c._reactorOnLadder ? 1 : 0]);
    let closest = Infinity;
    const crowd = () => {
        const all = [p].concat($gamePlayer.followers()._data.filter(c => c.isVisible()));
        for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) {
            const a1 = all[i], b1 = all[j];
            if (a1.x !== b1.x || a1.y !== b1.y || !Reactor3D.ladderAt($dataMap, a1.x, a1.y)) continue;
            if (!(a1._reactorOnLadder || b1._reactorOnLadder)) continue;
            closest = Math.min(closest, Math.abs((a1._reactorAlt || 0) - (b1._reactorAlt || 0)));
        }
    };
    const row = (f, held) => ({ party: party(),  f, held: held.join("+"), x: p.x, y: p.y, rx: +p._realX.toFixed(2), alt: Number.isFinite(p._reactorAlt) ? +p._reactorAlt.toFixed(2) : null,
        ground: Number.isFinite(p._reactorGround) ? +p._reactorGround.toFixed(2) : null, vz: +(p._reactorVz || 0).toFixed(3), ladder: !!p._reactorOnLadder, leap: !!p._reactorLeap, moving: p.isMoving(), dir: p.direction() });
    p.setDirection(4);
    await wait(60);
    out.before = row(-1, []);
    const R = Reactor3D;
    out.pass = [2, 4, 6, 8].map(d => ({ d, canPass: p.canPass(p.x, p.y, d), mapPass: p.isMapPassable(p.x, p.y, d), tile: $gameMap.isPassable(p.x, p.y, d),
        blocks0: R.terrainBlocks($dataMap, p.x, p.y, p.x + (d === 6 ? 1 : d === 4 ? -1 : 0), p.y + (d === 2 ? 1 : d === 8 ? -1 : 0), 0),
        ground: +R.groundHeightAt($dataMap, p.x + (d === 6 ? 1 : d === 4 ? -1 : 0) + 0.5, p.y + (d === 2 ? 1 : d === 8 ? -1 : 0) + 0.5, 0).toFixed(2) }));
    out.inputDir = (want.held = ["left"], Input.update(), p.getInputDirection());
    want.held = [];
    out.camRelative = typeof ReactorControls !== "undefined" && ReactorControls.cameraRelative ? ReactorControls.cameraRelative() : null;
    out.can = { canMove: p.canMove(), event: $gameMap.isEventRunning(), active: SceneManager._scene.isActive && SceneManager._scene.isActive(), controllable: SceneManager._scene.isPlayerControllable ? SceneManager._scene.isPlayerControllable() : null,
        busy: $gameMessage.isBusy(), interp: $gameMap._interpreter && $gameMap._interpreter._eventId, vehicle: p.isInVehicle(), transferring: p.isTransferring(), menu: !!SceneManager._scene._menuCalling };
    const log = [];
    let f = 0;
    for (const [frames, held, jump] of trials[a.trial]) {
        for (let i = 0; i < frames; i++, f++) {
            want.held = held;
            if (jump && i === 0) want.jump = true;
            await frame();
            crowd();
            if (f % a.every === 0) log.push(Object.assign(row(f, held), { dir4: Input.dir4, can: p.canMove() }));
        }
    }
    release();
    await wait(60);
    log.push(row("let go", []));
    out.closest = closest;
    out.top = Math.max(...log.map(r => r.alt || 0));
    out.held = log.some(r => r.ladder);
    out.log = log;
    out.refused = ReactorPhysics.lastJumpRefusal || null;
    Input.update = update;
    Game_Player.prototype.moveByInput = moveByInput;
    return out;
})()
