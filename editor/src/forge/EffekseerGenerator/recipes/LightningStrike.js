/**
 * Lightning Strike — a real strike, modeled on the stock ThunderOne
 * composition: jagged textured bolt columns with white cores and colored
 * sheaths that flicker/restrike, a blinding impact star with a horizontal
 * ground flash, radial sparks, ring and lingering halo.
 */
(function () {
    RR_EFK_RECIPE_REGISTRY.push({
        id: 'lightning-strike',
        name: 'Lightning Strike',
        category: 'Elements',
        textures: ['glow_soft', 'spark', 'lightning_fork', 'rays', 'streak', 'ring_soft'],
        params: [
            { key: 'color',  label: 'Bolt Color', type: 'color', default: '#9fd0ff' },
            { key: 'bolts',  label: 'Bolts',      type: 'range', default: 4, min: 1, max: 12, step: 1 },
            { key: 'spread', label: 'Spread',     type: 'range', default: 6, min: 0, max: 20, step: 1 },
            { key: 'size',   label: 'Size',       type: 'range', default: 14, min: 6, max: 30, step: 1 },
            { key: 'life',   label: 'Duration',   type: 'range', default: 35, min: 15, max: 80, step: 1 },
        ],
        build(p) {
            const B = RR_EfkBuilder;
            const U = RR_EfkRecipeUtil;
            const L = RR_EfkLayers;
            const { rf, rv3, v3 } = B;
            const col = U.hexToRgba(p.color);
            const WHITE = { r: 255, g: 255, b: 255 };
            const D = p.life;
            const H = p.size * 0.85;      // column height (world units)

            // One bolt column: flickering restrikes of a wide colored electric sheath
            // behind a razor-crisp forked white core (varied Z tilt & horizontal flip).
            const boltSprite = (w, c, a, tiltZ) => B.makeNode(RR_EfkFormat.NODE_TYPE.SPRITE, {
                commonValues: { maxGeneration: 3, life: rf(4, 7), generationTime: rf(4, 7) },
                translation: { type: 0, refEq: -1, position: v3(0, H * 0.48, 0) },
                rotation: { type: 0, refEq: -1, rotation: v3(0, 0, tiltZ) },
                scaling: { type: 0, refEq: -1, scale: v3(w, H, 1) },
                rendererCommon: { colorTextureIndex: 2, alphaBlend: 2, fadeOutType: 1, fadeOut: { frame: 2, params: [0, 0, 0] } },
                rendererParams: { billboard: 2, allColor: L.fixed(c, a) },
            });
            const bolts = [];
            for (let i = 0; i < p.bolts; i++) {
                const x = (i === 0 ? 0 : (Math.sin(i * 4.7) * p.spread * 0.34));
                const z = (i === 0 ? 0 : (Math.cos(i * 3.1) * p.spread * 0.18));
                const flip = (i % 2 === 0 ? 1 : -1);
                const tiltZ = (i === 0 ? 0 : Math.sin(i * 2.3) * 0.14);
                bolts.push(B.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                    commonValues: { ...L.BIND, maxGeneration: 1, generationTimeOffset: rf(i === 0 ? 0 : Math.round((i / Math.max(1, p.bolts)) * D * 0.25)), life: rf(D) },
                    translation: { type: 0, refEq: -1, position: v3(x, 0, z) },
                    children: [
                        boltSprite(flip * 3.0, col, 175, tiltZ),
                        boltSprite(flip * 2.0, WHITE, 255, tiltZ),
                    ],
                }));
            }

            // Ground flash: crisp horizontal electric discharge line (billboard: 2 preserves 90° Z rotation!)
            const groundFlash = B.makeNode(RR_EfkFormat.NODE_TYPE.SPRITE, {
                commonValues: { ...L.BIND, maxGeneration: 2, life: rf(5, 9), generationTime: rf(6) },
                rotation: { type: 0, refEq: -1, rotation: v3(0, 0, Math.PI / 2) },
                scaling: { type: 4, start: rf(1.0), end: rf(1.35), params: [0, 0, 1] },
                rendererCommon: { colorTextureIndex: 4, alphaBlend: 2, fadeOutType: 1, fadeOut: { frame: 4, params: [0, 0, 0] } },
                rendererParams: { billboard: 2, allColor: L.fixed(WHITE, 235) },
            });
            const groundFlashWrap = B.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                commonValues: { ...L.BIND, maxGeneration: 1, life: rf(D) },
                scaling: { type: 0, refEq: -1, scale: v3(p.size * 0.85, 1.1, 1) },
                children: [groundFlash],
            });

            const kids = [
                ...bolts,
                groundFlashWrap,
                // impact star + halo
                L.flash({ tex: 3, color: WHITE, from: p.size * 0.35, to: p.size * 0.72, size: p.size * 0.6, duration: 12, alpha: 255, fadeOut: 8 }),
                L.flash({ tex: 0, color: col, from: p.size * 0.4, to: p.size * 0.95, size: p.size * 0.85, duration: Math.round(D * 0.65), alpha: 155, fadeOut: Math.round(D * 0.4) }),
                L.glow({ tex: 0, color: col, size: p.size * 0.45, pulseTo: p.size * 0.58, start: 3, duration: Math.round(D * 0.8), alpha: 115, fadeIn: 2, fadeOut: Math.round(D * 0.4) }),
                L.shockRing({ tex: 5, color: col, size: p.size * 0.68, from: 1.4, width: 0.12, duration: 16, alpha: 225 }),
                // radial sparks kicked up from the strike point
                L.burst({ tex: 1, color: WHITE, color2: col, count: 28, size: 0.65, speed: 0.14, up: true,
                          gravity: 0.004, duration: Math.round(D * 0.55), cadence: 0.2,
                          dust: { tex: 1, color: col, size: 0.28 } }),
                L.motes({ tex: 1, color: col, count: 14, size: 0.36, radius: 2.8, vy: 0.018, duration: D, cadence: 1.8 }),
            ];
            return [L.act({ duration: D + 20 }, kids)];
        },
    });
})();
