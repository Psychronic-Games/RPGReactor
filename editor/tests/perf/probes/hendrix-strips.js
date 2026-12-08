(async () => {
    // Hendrix tile objects as the tilemap holds them (owner, 2026-12-06): each object's sprite and its row strips near
    // a place, with z, y, spriteId and their order among the tilemap's children.
    const a = Object.assign({ near: [18, 16], radius: 3 }, globalThis.__probeArgs || {});
    const frame = () => new Promise(res => requestAnimationFrame(res));
    for (let i = 0; i < 200; i++) await frame();
    const tilemap = SceneManager._scene._spriteset._tilemap, tw = $gameMap.tileWidth(), th = $gameMap.tileHeight();
    const holder = Object.values(SceneManager._scene._spriteset).find(v => v && Array.isArray(v._tileObjects)) || null;
    const objects = [];
    const lists = [];
    for (const key of Object.keys(SceneManager._scene._spriteset)) { const v = SceneManager._scene._spriteset[key]; if (v && Array.isArray(v._tileObjects)) lists.push([key, v]); }
    for (const [key, owner] of lists) for (const o of owner._tileObjects) {
        if (Math.abs(o.x - a.near[0]) > a.radius || Math.abs(o.y - a.near[1]) > a.radius) continue;
        const describe = s => s ? { index: tilemap.children.indexOf(s), z: s.z, y: +(s.y || 0).toFixed(2), spriteId: s.spriteId, parent: s.parent === tilemap ? 'tilemap' : (s.parent ? (s.parent.constructor && s.parent.constructor.name) : 'none'), visible: s.visible, kids: s.children ? s.children.length : 0 } : null;
        objects.push({ owner: key, at: [o.x, o.y], size: [o.columns, o.rows], sprite: describe(o.sprite), strips: (o.strips || []).map(describe), pieces: (o.pieces || []).length, cover: !!o.cover, sun: describe(o.sunSprite) });
    }
    const keys = Object.keys(SceneManager._scene._spriteset).filter(k => { const v = SceneManager._scene._spriteset[k]; return v && typeof v === 'object' && '_tileObjects' in v; });
    return { owners: keys, objects };
})()
