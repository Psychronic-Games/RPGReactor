/**
 * Coin — flat cylinder, axis along Y. Default orientation has the coin
 * face perpendicular to the camera (looking at heads/tails). Tilt with
 * the gizmo to see it edge-on or rotate it for a spinning-coin animation.
 *
 * Built as a low-poly cylinder using makeTaperedPrism with equal top/bot
 * dimensions (so it's a regular box), then we manually replace the verts
 * with a circular ring. Or simpler: build a custom cylinder mesh.
 */
function makeCoinShape() {
    const verts = [];
    const edges = [];
    const faces = [];
    const SIDES = 24;
    const radius = 0.95;
    const halfT  = 0.11; // crisp visible coin rim thickness

    // Build upright in the XY plane (faces at z = ±halfT) so the coin faces the
    // camera at rest and cycY=1 spins it smoothly heads-to-tails.
    for (let i = 0; i < SIDES; i++) {
        const a = (i / SIDES) * Math.PI * 2;
        verts.push([radius * Math.cos(a), radius * Math.sin(a), +halfT]); // front ring (0..SIDES-1)
    }
    for (let i = 0; i < SIDES; i++) {
        const a = (i / SIDES) * Math.PI * 2;
        verts.push([radius * Math.cos(a), radius * Math.sin(a), -halfT]); // back ring (SIDES..2*SIDES-1)
    }
    const frontCenter = verts.length; verts.push([0, 0, +halfT]);
    const backCenter  = verts.length; verts.push([0, 0, -halfT]);

    // Edges: front ring, back ring, rim reeds.
    for (let i = 0; i < SIDES; i++) {
        const n = (i + 1) % SIDES;
        edges.push([i, n]);
        edges.push([SIDES + i, SIDES + n]);
        edges.push([i, SIDES + i]);
    }

    // Rim faces (CCW viewed from outside: front-i -> back-i -> back-n -> front-n)
    for (let i = 0; i < SIDES; i++) {
        const n = (i + 1) % SIDES;
        const u0 = i / SIDES, u1 = (i + 1) / SIDES;
        faces.push({
            verts: [i, SIDES + i, SIDES + n, n],
            uvs:   [[u0, 0], [u0, 1], [u1, 1], [u1, 0]]
        });
    }
    const capUV = (i) => {
        const a = (i / SIDES) * Math.PI * 2;
        return [0.5 + 0.5 * Math.cos(a), 0.5 - 0.5 * Math.sin(a)];
    };
    // Front face (+Z normal): CCW in XY plane -> frontCenter, i, n
    for (let i = 0; i < SIDES; i++) {
        const n = (i + 1) % SIDES;
        faces.push({
            verts: [frontCenter, i, n],
            uvs:   [[0.5, 0.5], capUV(i), capUV(n)]
        });
    }
    // Back face (-Z normal): CW in XY plane -> backCenter, n, i
    for (let i = 0; i < SIDES; i++) {
        const n = (i + 1) % SIDES;
        faces.push({
            verts: [backCenter, SIDES + n, SIDES + i],
            uvs:   [[0.5, 0.5], capUV(n), capUV(i)]
        });
    }
    return { verts, edges, faces };
}

const COIN_SHAPE = makeCoinShape();

function renderCoinFrame(ctx, w, h, frameIdx, totalFrames, params) {
    render3DShape(ctx, w, h, frameIdx, totalFrames, params, COIN_SHAPE);
}

RR_ANIMATION_REGISTRY.push({
    categoryId:   'object',
    id:           'coin',
    name:         'Coin',
    description:  'Flat cylindrical coin — perfect for spinning-coin animations. Default cycY=1 spins it heads-to-tails. Texture the faces for custom currency.',
    defaultBlend: 'source-over',
    noRandomize:  [...OBJECT_NO_RANDOMIZE],
    params:       OBJECT_BASE_PARAMS,
    render:       renderCoinFrame
});
