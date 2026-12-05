(async () => {
    // For each rigid mesh with distance levels in view: the level the view picks now (its size on screen judged at the
    // nearest point of its bounding sphere) and the level it would pick judged at the nearest corner of its bounding
    // box, at Low, Medium and High. Says how much the sphere's bound costs on long or tall models.
    const Q = Reactor3D.Quality, D = Reactor3D.GeometryDetail, viewport = Reactor3D.viewport(), scene = viewport.scene();
    const frame = () => new Promise(res => requestAnimationFrame(res));
    const was = ConfigManager.graphicsQuality, begin = D.begin;
    const rows = {}, v = new THREE.Vector3();
    const boxDepth = (object, camera) => {
        const g = object.geometry; if (!g.boundingBox) g.computeBoundingBox();
        const b = g.boundingBox; let nearest = Infinity;
        for (let i = 0; i < 8; i++) { v.set(i & 1 ? b.max.x : b.min.x, i & 2 ? b.max.y : b.min.y, i & 4 ? b.max.z : b.min.z).applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse); if (-v.z < nearest) nearest = -v.z; }
        return nearest;
    };
    try {
        for (const setting of ["low", "medium", "high"]) {
            ConfigManager.graphicsQuality = setting;
            const until = performance.now() + 4000; while (performance.now() < until) await frame();
            let seen = null;
            D.begin = function(sc, camera, height, keep) { if (sc === scene && camera.isPerspectiveCamera && !seen) seen = { camera, height }; return begin.apply(this, arguments); };
            for (let i = 0; i < 30 && !seen; i++) await frame();
            D.begin = begin;
            if (!seen) { rows[setting] = "no draw seen"; continue; }
            const { camera, height } = seen, allowed = D.pixelError * Q.detail(), looseAllowed = Math.min(allowed, D.pixelError * D.LOOSE_DETAIL), list = [];
            scene.traverseVisible(object => {
                if (!object.isMesh || object.isSkinnedMesh || !D.eligible(object)) return;
                const state = D._states.get(object.geometry); if (!state || !state.levels.length) return;
                const g = object.geometry, scale = D.scaleBound(object.matrixWorld.elements);
                const center = v.copy(g.boundingSphere.center).applyMatrix4(object.matrixWorld).applyMatrix4(camera.matrixWorldInverse), centerDepth = -center.z;
                const sphere = Math.max(camera.near, centerDepth - g.boundingSphere.radius * scale), box = Math.max(camera.near, boxDepth(object, camera));
                const k = height * 0.5 * Math.abs(camera.projectionMatrix.elements[5]) * scale;
                const pick = depth => { let p = null; for (const level of state.levels) if (level.error * (k / depth) <= (level.loose ? looseAllowed : allowed)) p = level; return p ? Math.round(p.geometry.index.count / 3) : Math.round(g.index.count / 3); };
                let root = object; while (root.parent && root.parent !== scene && !(root.userData && root.userData.glbSize)) root = root.parent;
                list.push({ mesh: (root.name || object.name || "").slice(0, 30), whole: Math.round(g.index.count / 3), centerDepth: +centerDepth.toFixed(1), radius: +(g.boundingSphere.radius * scale).toFixed(1), sphereDepth: +sphere.toFixed(2), boxDepth: +box.toFixed(2),
                    bySphere: pick(sphere), byBox: pick(box), byCenter: pick(Math.max(camera.near, centerDepth)) });
            });
            list.sort((a, b) => b.bySphere - a.bySphere);
            rows[setting] = { height, detail: Q.detail(), meshes: list.length, trisBySphere: list.reduce((a, m) => a + m.bySphere, 0), trisByBox: list.reduce((a, m) => a + m.byBox, 0), top: list.slice(0, 8) };
        }
    } finally { ConfigManager.graphicsQuality = was; D.begin = begin; }
    return { map: $gameMap.mapId(), near: viewport.camera().near, rows };
})()
