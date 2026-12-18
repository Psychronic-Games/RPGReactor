/**
 * Shadow Pulse — a dark detonation in four acts:
 *   gather   (contracting violet ring + swelling black heart)
 *   pulse    (black shockwave with violet rim, filament star, glint spray)
 *   writhe   (shadow flames licking up, curling tendrils, orbiting glints)
 *   dissolve (gloom drifts up and thins)
 * The darkness is NORMAL-blend near-black (it eats the backdrop, like the
 * black hole's horizon); everything violet is additive so the effect reads
 * on any background.
 */
RR_EFK_RECIPE_REGISTRY.push({
    id: 'shadow-pulse',
    name: 'Shadow Pulse',
    category: 'Elements',
    textures: ['ring_soft', 'smoke', 'glow_soft', 'noise', 'rays', 'spark'],
    params: [
        { key: 'color',  label: 'Shadow Color', type: 'color', default: '#7a3ccf' },
        { key: 'radius', label: 'Radius',       type: 'range', default: 7, min: 2, max: 16, step: 1 },
        { key: 'gloom',  label: 'Gloom',        type: 'range', default: 6, min: 0, max: 20, step: 1 },
        { key: 'life',   label: 'Duration',     type: 'range', default: 55, min: 25, max: 110, step: 1 },
    ],
    build(p) {
        const B = RR_EfkBuilder;
        const U = RR_EfkRecipeUtil;
        const L = RR_EfkLayers;
        const { rf, rv3, v3 } = B;
        const violet = U.hexToRgba(p.color);
        const bright = {
            r: Math.min(255, Math.round(violet.r * 1.35 + 65)),
            g: Math.min(255, Math.round(violet.g * 1.25 + 35)),
            b: Math.min(255, Math.round(violet.b * 1.25 + 65)),
        };
        const dim = U.dim(violet, 0.55);
        const WHITE = { r: 255, g: 240, b: 255 };
        const INK = { r: 6, g: 2, b: 14 };
        const D = p.life;
        const R = p.radius;
        const bindAlways = { translationBindType: 2, rotationBindType: 2, scalingBindType: 2 };

        // ── act 1: GATHER — a bright violet ring contracts into the void heart
        const gather = B.makeNode(RR_EfkFormat.NODE_TYPE.RING, {
            commonValues: { ...bindAlways, maxGeneration: 1, life: rf(Math.round(D * 0.20)) },
            scaling: { type: 4, start: rf(R * 0.85), end: rf(R * 0.12), params: [0, 0, 1] },
            rendererCommon: {
                colorTextureIndex: 0, alphaBlend: 2,
                fadeInType: 1, fadeIn: { frame: 3, params: [0, 0, 0] },
            },
            rendererParams: {
                billboard: 0, vertexCount: 48,
                outerLocation: { type: 0, location: { x: 1.18, y: 0 } },
                innerLocation: { type: 0, location: { x: 0.82, y: 0 } },
                outerColor: L.fixed(violet, 0),
                centerColor: L.fixed(bright, 235),
                innerColor: L.fixed(WHITE, 165),
            },
        });

        // ── act 2: PULSE — dark wave framed by luminous violet shockwaves + filament star
        const t0 = Math.round(D * 0.14);
        const inkWave = B.makeNode(RR_EfkFormat.NODE_TYPE.RING, {
            commonValues: { ...bindAlways, maxGeneration: 2, life: rf(Math.round(D * 0.45)),
                            generationTime: rf(Math.round(D * 0.18)), generationTimeOffset: rf(t0) },
            scaling: { type: 4, start: rf(R * 0.15), end: rf(R * 0.88), params: [0, 0, 1] },
            rendererCommon: {
                colorTextureIndex: 0, alphaBlend: 1,
                fadeOutType: 1, fadeOut: { frame: Math.round(D * 0.2), params: [0, 0, 0] },
            },
            rendererParams: {
                billboard: 0, vertexCount: 48,
                outerLocation: { type: 0, location: { x: 1.24, y: 0 } },
                innerLocation: { type: 0, location: { x: 0.72, y: 0 } },
                outerColor: L.fixed(INK, 0),
                centerColor: L.fixed(INK, 220),
                innerColor: L.fixed(INK, 40),
            },
        });
        const kids = [
            gather,
            inkWave,
            L.shockRing({ tex: 0, color: bright, size: R * 1.45, from: R * 0.22, width: 0.13,
                          start: t0, duration: Math.round(D * 0.48), alpha: 245 }),
            L.shockRing({ tex: 0, color: violet, size: R * 1.75, from: R * 0.30, width: 0.10,
                          start: t0 + 6, duration: Math.round(D * 0.52), alpha: 215 }),
            L.shockRing({ tex: 0, color: WHITE, size: R * 1.15, from: R * 0.18, width: 0.07,
                          start: t0 + 2, duration: Math.round(D * 0.34), alpha: 205 }),
            L.flash({ tex: 4, color: bright, from: R * 0.45, to: R * 1.25, size: R * 1.0,
                      start: t0, duration: Math.round(D * 0.36), alpha: 245, fadeOut: Math.round(D * 0.2) }),
            L.flash({ tex: 4, color: WHITE, from: R * 0.35, to: R * 0.85, size: R * 0.75,
                      start: t0, duration: 12, alpha: 225, fadeOut: 8 }),
        ];

        // Luminous violet eclipse corona framing a pitch-black void core (clearly readable on dark AND bright maps!)
        const heart = (size, tex, color, alpha, cycle, offset) => B.makeNode(RR_EfkFormat.NODE_TYPE.SPRITE, {
            commonValues: { ...bindAlways, maxGeneration: 99999, life: rf(cycle),
                            generationTime: rf(Math.round(cycle / 2)), generationTimeOffset: rf(offset || t0) },
            scaling: { type: 4, start: rf(size * 0.85), end: rf(size * 1.15), params: [0, 0, 1] },
            rendererCommon: {
                colorTextureIndex: tex, alphaBlend: color === INK ? 1 : 2,
                fadeInType: 1, fadeIn: { frame: Math.round(cycle * 0.3), params: [0, 0, 0] },
                fadeOutType: 1, fadeOut: { frame: Math.round(cycle * 0.35), params: [0, 0, 0] },
            },
            rendererParams: { allColor: L.fixed(color, alpha) },
        });
        const heartWrap = B.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
            commonValues: { ...bindAlways, maxGeneration: 1, generationTimeOffset: rf(t0), life: rf(Math.round(D * 0.78)) },
            children: [
                heart(R * 1.65, 3, violet, 205, 38, 0),
                heart(R * 1.30, 2, bright, 195, 28, 6),
                heart(R * 0.62, 2, INK, 250, 34, 0),
                L.shockRing({ tex: 0, color: bright, from: R * 0.30, size: R * 0.42, width: 0.15,
                              start: 0, duration: Math.round(D * 0.72), alpha: 245 }),
            ],
        });
        kids.push(heartWrap);

        // ── act 3: WRITHE — shadow-violet flames, curling tendrils, glowing void sparks
        if (p.gloom > 0) {
            kids.push(L.puffs({ tex: 1, color: dim, count: p.gloom + 4, size: R * 0.72, area: R * 0.75,
                                rise: 0.032, alpha: 185, start: t0, duration: Math.round(D * 0.78),
                                cadence: 1.4, fadeOut: Math.round(D * 0.3) }));
            kids.push(L.burst({ tex: 3, color: bright, color2: violet, count: Math.round(p.gloom * 1.2 + 6), size: R * 0.42,
                                speed: 0.085, radius: R * 0.35, start: t0 + 2,
                                duration: Math.round(D * 0.7), cadence: 0.9, fadeOut: 12 }));
        }
        kids.push(L.tendrils({ tex: 2, color: bright, count: 11, speed: 0.10, curl: 0.065, tail: 24,
                               width: 0.28, start: t0, duration: Math.round(D * 0.68), alpha: 240 }));
        kids.push(L.motes({ tex: 5, color: bright, count: 22, size: 0.62, radius: R * 1.2, vy: 0.024,
                            start: t0, duration: Math.round(D * 0.85), cadence: 1.0, alpha: 250 }));

        return [L.act({ duration: D + 25 }, kids)];
    },
});
