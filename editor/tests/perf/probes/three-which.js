(async () => {
    // Which Three.js a plugin found (owner, 2026-12-06: Hendrix 3D Light and Shadow on Reactor): the revision on
    // window, the scripts the page loaded, and the WebGL renderers made since the probe started counting.
    const frame = () => new Promise(res => requestAnimationFrame(res));
    for (let i = 0; i < 120; i++) await frame();
    return { revision: window.THREE && THREE.REVISION, scripts: [...document.scripts].map(s => (s.src || '').split('/').pop()).filter(n => /three|Hendrix/i.test(n)),
        hooked: typeof Tilemap.prototype._h3dPrepare };
})()
