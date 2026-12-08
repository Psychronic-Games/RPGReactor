(async () => {
    // The Demo's Stargate Gun (owner, 2026-12-07): picked up in the Reactor room (its event gives it and equips it), then
    // fired both ways and walked through, with its sounds and animations. Run on the Reactor room (`--maps=1,24,46`).
    const frame = () => new Promise(res => requestAnimationFrame(res)), wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const p = $gamePlayer, O = Reactor3D.Openings, out = { errors: [] };
    addEventListener("error", e => out.errors.push(String(e.message)));
    await wait(60);
    // Every message read at once.
    Window_Message.prototype.isTriggered = function() { return true; };
    const animations = [];
    const ask = Game_Temp.prototype.requestAnimation;
    Game_Temp.prototype.requestAnimation = function(targets, id) { animations.push(id); return ask.apply(this, arguments); };
    p.setDirection(8);
    const event = $gameMap.event(28);
    out.event = event ? { x: event.x, y: event.y, page: event.findProperPageIndex() } : null;
    if (event) event.start();
    for (let i = 0; i < 600 && ($gameMap.isEventRunning() || $gameMessage.isBusy()); i++) await frame();
    const leader = $gameParty.leader();
    out.equipped = leader.equips().map(e => e && e.name).filter(Boolean);
    out.spec = p.openingGunSpec();
    out.pageAfter = event ? event.findProperPageIndex() : null;
    await wait(20);
    p.setDirection(4); out.a = p.fireOpeningGun("a");
    await wait(20);
    p.setDirection(6); out.b = p.fireOpeningGun("b");
    await wait(40);
    out.ends = JSON.parse(JSON.stringify(O.gunEnds()));
    out.drawn = O.group ? O.group.children.map(m => [m.name, m.scale.x.toFixed(2), m.children.length]) : null;
    const A = out.ends.a;
    if (A) { p.locate(A.x, A.y); await wait(5); p.moveStraight({ north: 8, east: 6, south: 2, west: 4 }[A.side]); await wait(30); }
    out.after = { x: p.x, y: p.y, d: p.direction(), crossed: O.stats.crossed };
    out.animations = animations;
    Game_Temp.prototype.requestAnimation = ask;
    return out;
})()
