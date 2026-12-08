(async () => {
    // If a large rigid mesh were cut into spatial pieces (a grid over its box), how much of it would be out of the
    // camera's view where the player stands, and how far off the rest is. An estimate of what cutting could save,
    // before anything is built: nothing is changed.
    const args = Object.assign({ cells: 4, minTriangles: 100000 }, globalThis.__probeArgs || {});
    const viewport = Reactor3D.viewport(), scene = viewport.scene(), camera = viewport.camera();
    camera.updateMatrixWorld();
    const frustum = new THREE.Frustum().setFromProjectionMatrix(new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const out = [], v = new THREE.Vector3(), box = new THREE.Box3();
    scene.traverseVisible(object => {
        if (!object.isMesh || object.isSkinnedMesh || !object.geometry || !object.geometry.index) return;
        const g = object.geometry, index = g.index.array, pos = g.attributes.position, tris = index.length / 3;
        if (tris < args.minTriangles || pos.isInterleavedBufferAttribute) return;
        if (!g.boundingBox) g.computeBoundingBox();
        const b = g.boundingBox, n = args.cells, size = new THREE.Vector3().subVectors(b.max, b.min), p = pos.array;
        const count = new Uint32Array(n * n * n);
        const cell = (x, lo, s) => Math.min(n - 1, Math.max(0, Math.floor((x - lo) / (s || 1) * n)));
        for (let t = 0; t < index.length; t += 3) {
            const a = index[t] * 3, c = index[t + 1] * 3, d = index[t + 2] * 3;
            const x = (p[a] + p[c] + p[d]) / 3, y = (p[a + 1] + p[c + 1] + p[d + 1]) / 3, z = (p[a + 2] + p[c + 2] + p[d + 2]) / 3;
            count[cell(x, b.min.x, size.x) + n * (cell(y, b.min.y, size.y) + n * cell(z, b.min.z, size.z))]++;
        }
        let inView = 0, outOfView = 0, cellsUsed = 0, cellsInView = 0; const bands = { "under 4 tiles": 0, "4 to 8": 0, "8 to 16": 0, "over 16": 0 };
        for (let i = 0; i < count.length; i++) {
            if (!count[i]) continue; cellsUsed++;
            const cx = i % n, cy = Math.floor(i / n) % n, cz = Math.floor(i / (n * n));
            box.min.set(b.min.x + size.x * cx / n, b.min.y + size.y * cy / n, b.min.z + size.z * cz / n);
            box.max.set(b.min.x + size.x * (cx + 1) / n, b.min.y + size.y * (cy + 1) / n, b.min.z + size.z * (cz + 1) / n);
            box.applyMatrix4(object.matrixWorld);
            if (!frustum.intersectsBox(box)) { outOfView += count[i]; continue; }
            inView += count[i]; cellsInView++;
            const d = box.distanceToPoint(camera.position);
            bands[d < 4 ? "under 4 tiles" : d < 8 ? "4 to 8" : d < 16 ? "8 to 16" : "over 16"] += count[i];
        }
        let root = object; while (root.parent && root.parent !== scene && !(root.userData && root.userData.glbSize)) root = root.parent;
        const world = new THREE.Box3().copy(b).applyMatrix4(object.matrixWorld), extent = new THREE.Vector3().subVectors(world.max, world.min);
        out.push({ model: String(root.userData && root.userData.rrModelName || root.name || object.name).slice(0, 40), triangles: tris, tiles: [extent.x, extent.y, extent.z].map(x => +x.toFixed(1)), cameraInside: world.containsPoint(camera.position),
            cellsUsed, cellsInView, inView, outOfView, shareOutOfView: +(outOfView / tris).toFixed(2), inViewByDistance: bands });
    });
    out.sort((a, b) => b.triangles - a.triangles);
    return { map: $gameMap.mapId(), at: [$gamePlayer.x, $gamePlayer.y], cells: args.cells, meshes: out };
})()
