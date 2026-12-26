/**
 * Fire Burst — rebuilt as a staged composition (pro grammar, ~18 nodes):
 * white-hot pop → heat rings → ember fountain carrying spark dust →
 * licking flame tendrils → normal-blend body glow under an additive core
 * → late smoke and rising cinders.
 */
RR_EFK_RECIPE_REGISTRY.push({
    id: 'fire-burst',
    name: 'Fire Burst',
    category: 'Elements',
    textures: ['glow_soft', 'particle_hard', 'ring_soft', 'streak', 'spark', 'smoke', 'flame', 'rays'],
    params: [
        { key: 'color',  label: 'Flame Color', type: 'color',  default: '#ff8830' },
        { key: 'tip',    label: 'Ember Tip',   type: 'color',  default: '#ff3010' },
        { key: 'count',  label: 'Embers',      type: 'range',  default: 26, min: 6, max: 80, step: 1 },
        { key: 'size',   label: 'Size',        type: 'range',  default: 10, min: 3, max: 30, step: 1 },
        { key: 'spread', label: 'Spread',      type: 'range',  default: 10, min: 2, max: 30, step: 1 },
        { key: 'life',   label: 'Duration',    type: 'range',  default: 45, min: 20, max: 100, step: 1 },
        { key: 'smoke',  label: 'Smoke',       type: 'toggle', default: true },
    ],
    build(p) {
        const B = RR_EfkBuilder;
        const U = RR_EfkRecipeUtil;
        const L = RR_EfkLayers;
        const { rf, v3 } = B;
        const hot = U.hexToRgba(p.color);
        const tip = U.hexToRgba(p.tip);
        const GOLD = { r: 255, g: 225, b: 145 };
        const WHITE = { r: 255, g: 252, b: 230 };
        const D = p.life;
        const spd = 0.012 * p.spread;
        const spreadMul = spd / 0.12;   // 1.0 at default spread = 10

        const children = [
            // Act 1 — ignition burst: white-hot flash + radial flare + camera & 3D ground heat rings
            L.flash({ tex: 0, color: WHITE, from: 3.8, to: 10.5, size: 9, start: 0, duration: Math.round(D * 0.24), alpha: 255 }),
            L.flash({ tex: 7, color: GOLD,  from: 3.2, to: 11.5, size: 9.5, start: 0, duration: Math.round(D * 0.30), alpha: 220 }),
            L.shockRing({ tex: 2, color: hot, from: 1.8, size: 10.5 * spreadMul, width: 0.12, start: 0, duration: Math.round(D * 0.36), alpha: 225 }),
            B.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
                commonValues: { ...L.BIND, maxGeneration: 1, life: rf(Math.round(D * 0.65)) },
                rotation: { type: 0, refEq: -1, rotation: v3(Math.PI / 2, 0, 0) },
                children: [
                    L.shockRing({ tex: 2, color: GOLD, from: 1.5, size: 12.5 * spreadMul, width: 0.16, start: 0, duration: Math.round(D * 0.42), alpha: 240, billboard: 2 }),
                    L.shockRing({ tex: 5, color: { r: 36, g: 24, b: 18 }, from: 2.0, size: 14.5 * spreadMul, width: 0.28, start: 2, duration: Math.round(D * 0.55), alpha: 150, blend: 1, billboard: 2 }),
                ],
            }),
            // Act 2 — layered organic licking flame tongues + charred contrast body
            L.burst({ tex: 6, color: GOLD, color2: tip, count: p.count, size: 5.0,
                      speed: 0.115 * spreadMul, up: true, gravity: -0.0055, radius: 1.3 * spreadMul,
                      duration: Math.round(D * 0.85), cadence: 0.42, fadeOut: 12 }),
            L.burst({ tex: 6, color: hot, color2: tip, count: Math.round(p.count * 0.7), size: 5.8,
                      speed: 0.085 * spreadMul, up: true, gravity: -0.004, radius: 1.0 * spreadMul, blend: 1, alpha: 205,
                      start: 2, duration: Math.round(D * 0.82), cadence: 0.7, fadeOut: 14 }),
            // Act 3 — crisp flying embers + twin curling fire tendrils
            L.burst({ tex: 4, color: WHITE, color2: hot, count: Math.round(p.count * 0.75), size: 0.7,
                      speed: 0.14 * spreadMul, up: true, gravity: 0.0025, duration: Math.round(D * 0.75), cadence: 0.45,
                      dust: { tex: 4, color: hot, size: 0.3 }, fadeOut: 8 }),
            L.tendrils({ tex: 0, color: hot, count: 9, speed: 0.075 * spreadMul, curl: 0.05, tail: 22, width: 0.26,
                         start: 1, duration: Math.round(D * 0.75), alpha: 240 }),
            L.tendrils({ tex: 3, color: GOLD, count: 5, speed: 0.09 * spreadMul, curl: 0.04, tail: 16, width: 0.14, seed: 11,
                         start: 2, duration: Math.round(D * 0.62), alpha: 230 }),
            // Core heat mass
            L.glow({ tex: 5, color: U.dim(tip, 0.75), size: 5.8, blend: 1, alpha: 125,
                     start: 1, duration: Math.round(D * 0.88), fadeIn: 3, fadeOut: Math.round(D * 0.45) }),
            L.glow({ tex: 0, color: hot, size: 4.2, pulseTo: 5.6, alpha: 215,
                     start: 1, duration: Math.round(D * 0.78), fadeOut: Math.round(D * 0.4) }),
            // Act 4 — rising embers
            L.motes({ tex: 4, color: GOLD, count: 18, size: 0.36, radius: 2.2 * spreadMul, vy: 0.042,
                      start: Math.round(D * 0.2), duration: Math.round(D * 0.95), cadence: 1.8 }),
        ];
        if (p.smoke) {
            children.push(L.puffs({ tex: 5, color: { r: 44, g: 36, b: 32 }, count: 9, size: 3.4, area: 1.3 * spreadMul,
                                    rise: 0.036, alpha: 140, start: Math.round(D * 0.18), duration: Math.round(D * 1.25) }));
        }

        const S = p.size * 0.135;
        return [B.makeNode(RR_EfkFormat.NODE_TYPE.NONE, {
            commonValues: {
                translationBindType: 2, rotationBindType: 2, scalingBindType: 2,
                maxGeneration: 1, life: rf(Math.round(D * 2.4) + 30), removeWhenChildrenIsExtinct: 1,
            },
            scaling: { type: 0, refEq: -1, scale: v3(S, S, S) },
            children,
        })];
    },
});
