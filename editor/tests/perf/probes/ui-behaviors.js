(async () => {
    // Show or hide a node and Play sound in the running game (owner, 2026-12-06): an interface of a hidden panel with a
    // text in it and a button that turns the panel over and plays a sound effect, opened, the button pressed twice,
    // each time which windows show and what was played. Nothing is saved: the interface is added to the loaded list only.
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const wait = async n => { for (let i = 0; i < n; i++) await frame(); };
    const list = window.$dataUserInterfaces, id = list.length;
    const se = ($dataSystem.sounds && $dataSystem.sounds[1] && $dataSystem.sounds[1].name) || "Cursor1";
    list[id] = { id, name: "Probe", mode: "scene", nodes: [
        { id: 1, type: "box", x: 100, y: 100, width: 400, height: 240, fill: "window", visible: { type: "never" } },
        { id: 2, type: "text", parent: 1, x: 20, y: 20, width: 300, height: 40, text: "Inside the panel" },
        { id: 3, type: "button", x: 100, y: 400, width: 260, height: 60, text: "Toggle panel",
            action: { type: "nodeVisibility", id: 1, visibility: "toggle" } },
        { id: 4, type: "button", x: 100, y: 480, width: 260, height: 60, text: "Sound",
            action: { type: "playSound", soundKind: "se", sound: { name: se, volume: 90, pitch: 100, pan: 0 } } },
        { id: 5, type: "button", x: 100, y: 560, width: 260, height: 60, text: "Copy",
            action: { type: "copyText", copyText: "\\C[2]Friend code: \\V[1]-\\N[1]" } }
    ], firstFocus: 3 };
    $gameVariables.setValue(1, 4521);
    const played = [], playSe = AudioManager.playSe;
    AudioManager.playSe = function(sound) { played.push(sound && sound.name); return playSe.apply(this, arguments); };
    ReactorUI.call(id);
    for (let i = 0; i < 300 && !(SceneManager._scene instanceof Scene_ReactorUI && SceneManager._scene.isActive()); i++) await frame();
    await wait(60);
    const scene = SceneManager._scene;
    const shown = () => scene._nodeWindows.map(w => w.node().id + (w.visible ? ":shown" : ":hidden")).join(" ");
    const out = { opened: scene instanceof Scene_ReactorUI, start: shown() };
    const press = async nodeId => {
        const window = scene._nodeWindows.find(w => w.node().id === nodeId);
        played.length = 0;
        scene.runAction(window.node().action);
        await wait(20);
        return { after: shown(), played: played.slice() };
    };
    out.toggle1 = await press(3);
    out.toggle2 = await press(3);
    out.sound = await press(4);
    // Copy: pressed with the Copy button focused, as a player would, then the clipboard read back.
    scene.setFocus(scene._nodeWindows.findIndex(w => w.node().id === 5));
    await press(5);
    out.copied = nw.Clipboard.get().get("text");
    out.expected = "Friend code: 4521-" + $gameActors.actor(1).name();
    AudioManager.playSe = playSe;
    return out;
})()
