#!/usr/bin/env node
/**
 * Builds the skin's fine detail (pores, creases round the eyes, nostrils and lips, the lines of age) from MakeHuman's
 * CC0 photo skins, for RRCharacterSkin to lay over the painted skin.
 *
 *   node editor/build-scripts/build-skin-detail.cjs <makehuman skins folder>
 *
 * The folder is the `skins` of makehuman_system_assets (makehumancommunity.org, CC0 1.0): young, middleage and old,
 * caucasian, female and male. Each photo's brightness over its own blur (inside the skin only: the blur never reaches
 * across a chart's edge) is its detail, without its color, its tan or its makeup. Written to
 * src/forge/Character3D/data/skin-detail.png: the six pictures side by side, grey, 128 for no change.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');

const SKINS = process.argv[2];
if (!SKINS || !fs.existsSync(path.join(SKINS, 'young_caucasian_female'))) {
    console.error('usage: build-skin-detail.cjs <makehuman skins folder>');
    process.exit(1);
}
const OUT = path.join(__dirname, '..', 'src', 'forge', 'Character3D', 'data');
const SIZE = 1024, SIGMA = 6, RANGE = 0.4, CAP = 0.05;
// The order RRCharacterSkin reads them in: by age, then sex.
const MAPS = ['young_caucasian_female', 'young_caucasian_male', 'middleage_caucasian_female', 'middleage_caucasian_male', 'old_caucasian_female', 'old_caucasian_male'];

(async () => {
    const Body = require(path.join(__dirname, '..', 'src', 'forge', 'Character3D', 'HumanBody.js'));
    const pack = await Body.loadPack();
    const mask = skinMask(pack.body, SIZE);
    const out = new PNG({ width: SIZE * MAPS.length, height: SIZE, colorType: 0, inputColorType: 0, bitDepth: 8 });
    out.data = Buffer.alloc(SIZE * MAPS.length * SIZE);
    MAPS.forEach((name, m) => {
        const folder = path.join(SKINS, name), file = fs.readdirSync(folder).find(f => f.endsWith('.png'));
        const photo = PNG.sync.read(fs.readFileSync(path.join(folder, file)));
        const L = luminance(photo, SIZE), detail = highPass(L, mask, SIZE);
        for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) out.data[y * SIZE * MAPS.length + m * SIZE + x] = detail[y * SIZE + x];
        console.log(name, file);
    });
    const png = PNG.sync.write(out, { colorType: 0, inputColorType: 0 });
    fs.writeFileSync(path.join(OUT, 'skin-detail.png'), png);
    console.log('skin-detail.png', SIZE * MAPS.length + 'x' + SIZE, (png.length / 1e6).toFixed(2) + ' MB');
})().catch(e => { console.error(e); process.exit(1); });

/** Which texels the body's skin covers (its chart triangles, a texel round them). */
function skinMask(body, size) {
    const M = new Uint8Array(size * size), U = body.uv, I = body.index;
    for (let t = 0; t < I.length; t += 3) {
        const px = [0, 1, 2].map(k => U[I[t + k] * 2] * size), py = [0, 1, 2].map(k => U[I[t + k] * 2 + 1] * size);
        const area = (px[1] - px[0]) * (py[2] - py[0]) - (px[2] - px[0]) * (py[1] - py[0]);
        if (Math.abs(area) < 1e-9) continue;
        const x0 = Math.max(0, Math.floor(Math.min(...px)) - 1), x1 = Math.min(size - 1, Math.ceil(Math.max(...px)) + 1);
        const y0 = Math.max(0, Math.floor(Math.min(...py)) - 1), y1 = Math.min(size - 1, Math.ceil(Math.max(...py)) + 1);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
            const cx = x + 0.5, cy = y + 0.5;
            const w0 = ((px[1] - cx) * (py[2] - cy) - (px[2] - cx) * (py[1] - cy)) / area, w1 = ((px[2] - cx) * (py[0] - cy) - (px[0] - cx) * (py[2] - cy)) / area;
            if (w0 >= -0.02 && w1 >= -0.02 && 1 - w0 - w1 >= -0.02) M[y * size + x] = 1;
        }
    }
    return M;
}

/** The photo's brightness at `size`, box-averaged down (sRGB values, 0..1). */
function luminance(photo, size) {
    const k = photo.width / size, L = new Float32Array(size * size);
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
        let s = 0;
        for (let j = 0; j < k; j++) for (let i = 0; i < k; i++) {
            const o = ((y * k + j) * photo.width + x * k + i) * 4;
            s += 0.2126 * photo.data[o] + 0.7152 * photo.data[o + 1] + 0.0722 * photo.data[o + 2];
        }
        L[y * size + x] = s / (k * k * 255);
    }
    return L;
}

/** Brightness over its blur inside the mask, as bytes: 128 the same, 0 and 255 at 1 -/+ RANGE. */
function highPass(L, M, size) {
    const r = Math.ceil(SIGMA * 3), w = Array.from({ length: r * 2 + 1 }, (_, i) => Math.exp(-((i - r) ** 2) / (2 * SIGMA * SIGMA)));
    const blur = src => {
        const tmp = new Float32Array(size * size), out = new Float32Array(size * size);
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { let s = 0; for (let i = -r; i <= r; i++) { const xx = x + i; if (xx >= 0 && xx < size) s += src[y * size + xx] * w[i + r]; } tmp[y * size + x] = s; }
        for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { let s = 0; for (let i = -r; i <= r; i++) { const yy = y + i; if (yy >= 0 && yy < size) s += tmp[yy * size + x] * w[i + r]; } out[y * size + x] = s; }
        return out;
    };
    const LM = new Float32Array(size * size), Mf = new Float32Array(size * size);
    for (let o = 0; o < size * size; o++) { Mf[o] = M[o]; LM[o] = L[o] * M[o]; }
    const bL = blur(LM), bM = blur(Mf), out = new Uint8Array(size * size).fill(128);
    const d = new Float32Array(size * size), d2 = new Float32Array(size * size);
    for (let o = 0; o < size * size; o++) {
        if (!M[o] || bM[o] < 1e-3) continue;
        d[o] = (L[o] + 0.02) / (bL[o] / bM[o] + 0.02) - 1;
        d2[o] = d[o] * d[o];
    }
    // Held to the strength of skin: where the photo's detail is far stronger all round (the scalp's hair roots, painted
    // stubble) it is scaled down to it; a crease or a pore stands out from its surroundings and is kept.
    const spread = blur(d2);
    for (let o = 0; o < size * size; o++) {
        if (!M[o] || bM[o] < 1e-3) continue;
        const local = Math.sqrt(spread[o] / bM[o]), keep = Math.min(1, CAP / Math.max(local, 1e-6));
        out[o] = Math.max(0, Math.min(255, Math.round(128 + d[o] * keep / RANGE * 127)));
    }
    return out;
}
