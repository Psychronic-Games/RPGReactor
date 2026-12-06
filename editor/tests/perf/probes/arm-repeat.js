(async () => {
    // The Reactor room's monitor arms (props with MonitorArmExtend, Repeat ticked): each start of an arm's play over
    // eight seconds, and the part's turn sampled, to see it go out and back again.
    const holders = [...SceneManager._scene._spriteset._reactor3d.scene._modelInstances.values()]
        .filter(h => h.character && h.character.event && /MonitorArm/.test(JSON.stringify(Reactor3D.propOf ? Reactor3D.propOf(h.character) || {} : {})));
    if (!holders.length) return { error: "no arm" };
    const h = holders[0], starts = [], frames = [];
    const from = performance.now();
    while (performance.now() - from < 8000) {
        await new Promise(r => requestAnimationFrame(r));
        if (h.action && starts[starts.length - 1] !== h.action.frame) starts.push(h.action.frame);
    }
    return { arms: holders.length, action: h.action && h.action.name, starts, until: h.action && h.action.until };
})()
