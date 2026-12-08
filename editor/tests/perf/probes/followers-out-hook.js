(() => {
    // 38 seconds after it is installed (before the new game), the party's followers are taken out of the 3D scene:
    // a CPU profile from the 45th second then shows the frame without them.
    setTimeout(() => {
        try {
            const mapScene = SceneManager._scene._spriteset._reactor3d.scene; let n = 0;
            for (const holder of mapScene._modelInstances.values()) { const c = holder.character, o = holder.object;
                if (o && o.parent && c !== $gamePlayer && Reactor3D.partyCharacter(c) && !(c._eventId >= (Reactor3D.PROP_EVENT_BASE || 10000))) { o.parent.remove(o); n++; } }
            window.__followersOut = n;
        } catch (e) { window.__followersOut = String(e); }
    }, 38000);
    return true;
})()
