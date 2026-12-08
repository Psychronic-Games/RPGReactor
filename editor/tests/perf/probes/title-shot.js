(async () => {
    // The title screen as the game shows it (the project's own Title Screen interface where it has one), settled,
    // for a picture taken with --shot.
    const frame = () => new Promise(res => requestAnimationFrame(res));
    SceneManager.goto(Scene_Title);
    for (let i = 0; i < 600 && !(SceneManager._scene && SceneManager._scene.isActive && SceneManager._scene.isActive() && !(SceneManager._scene instanceof Scene_Map)); i++) await frame();
    for (let i = 0; i < 240; i++) await frame();
    return { scene: SceneManager._scene && SceneManager._scene.constructor.name };
})()
