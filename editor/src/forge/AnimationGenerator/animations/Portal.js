/**
 * Portal — Stargate-style shimmering event horizon, built on a real
 * discrete-wave-equation water simulation.
 *
 * Performance:
 *   - Wave simulation depth maps are cached per (gridSize, frameCount,
 *     rainCount, damping, rainSeed, dropSpread) with an interior branch-free
 *     wave stencil.
 *   - Base radial gradient pixels are computed directly into a cached
 *     Uint8ClampedArray (eliminates per-frame `getImageData` GPU→CPU readbacks).
 *   - Per-pixel polar geometry (distFrac, swirl sin/cos base, edgeFade,
 *     rimLight) is precomputed once per disc diameter `D` so the inner loop
 *     does zero sqrt / atan2 / sin / pow calls.
 */
(function () {
    const WATER_CACHE = new Map();
    const WATER_CACHE_LIMIT = 16;

    const GEO_CACHE = { D: 0 };
    const BASE_CACHE = { key: '', pix: null };
    const OUT_CACHE = { D: 0, img: null };

    function parseHexRGB(hex) {
        const s = String(hex || '#ffffff').replace('#', '');
        if (s.length === 3) {
            return [
                parseInt(s[0] + s[0], 16) || 0,
                parseInt(s[1] + s[1], 16) || 0,
                parseInt(s[2] + s[2], 16) || 0,
            ];
        }
        return [
            parseInt(s.slice(0, 2), 16) || 0,
            parseInt(s.slice(2, 4), 16) || 0,
            parseInt(s.slice(4, 6), 16) || 0,
        ];
    }

    function simulateWater(W, H, N, rainCount, damping, rainSeed, dropSpread) {
        const SETTLE_LOOPS = 2;          // quasi-periodic steady state
        const CLIPPING     = 5;          // max abs amplitude per cell

        const drops = [];
        const cx = W * 0.5;
        const cy = H * 0.5;
        const maxOffR = Math.min(W, H) * 0.42 * Math.max(0, Math.min(1, dropSpread));
        for (let i = 0; i < rainCount; i++) {
            const seed = i * 1.0 + rainSeed;
            const sA = Math.sin(seed * 12.9898 + 1.1) * 43758.5453;  const rA = sA - Math.floor(sA);
            const sB = Math.sin(seed * 78.233  + 2.2) * 43758.5453;  const rB = sB - Math.floor(sB);
            const sD = Math.sin(seed * 5.71    + 4.4) * 43758.5453;  const rD = sD - Math.floor(sD);
            const frame = Math.floor((i + 0.5) / rainCount * N);
            const radius = maxOffR * Math.sqrt(rA);
            const angle  = rB * Math.PI * 2;
            drops.push({
                frame,
                x:    Math.floor(cx + radius * Math.cos(angle)),
                y:    Math.floor(cy + radius * Math.sin(angle)),
                pressure: 1.8 + rD * 2.0
            });
        }
        drops.sort((a, b) => a.frame - b.frame);

        let map1 = new Float32Array(W * H);
        let map2 = new Float32Array(W * H);
        const allMaps = new Array(N);

        const splashR = 3;
        const splashR2 = splashR * splashR;
        const Wm1 = W - 1, Hm1 = H - 1;

        for (let loop = 0; loop <= SETTLE_LOOPS; loop++) {
            let dropIdx = 0;
            for (let f = 0; f < N; f++) {
                while (dropIdx < drops.length && drops[dropIdx].frame === f) {
                    const drop = drops[dropIdx];
                    const y0 = Math.max(0, drop.y - splashR);
                    const y1 = Math.min(Hm1, drop.y + splashR);
                    const x0 = Math.max(0, drop.x - splashR);
                    const x1 = Math.min(Wm1, drop.x + splashR);
                    for (let py = y0; py <= y1; py++) {
                        const dy = py - drop.y;
                        const dy2 = dy * dy;
                        const rowBase = py * W;
                        for (let px = x0; px <= x1; px++) {
                            const dx = px - drop.x;
                            const d2 = dx * dx + dy2;
                            if (d2 <= splashR2) {
                                map1[rowBase + px] -= drop.pressure * (1 - d2 / splashR2);
                            }
                        }
                    }
                    dropIdx++;
                }

                // Fast branch-free interior stencil (1..Hm1-1, 1..Wm1-1)
                for (let y = 1; y < Hm1; y++) {
                    const rowBase = y * W;
                    const upBase = rowBase - W;
                    const dnBase = rowBase + W;
                    for (let x = 1; x < Wm1; x++) {
                        const idx = rowBase + x;
                        let v = ((map1[idx - 1] + map1[idx + 1] + map1[upBase + x] + map1[dnBase + x]) * 0.5 - map2[idx]) * damping;
                        if (v >  CLIPPING) v =  CLIPPING;
                        else if (v < -CLIPPING) v = -CLIPPING;
                        map2[idx] = v;
                    }
                }
                // Border cells (zero-Dirichlet outside boundary)
                for (let x = 0; x < W; x++) {
                    let vT = ((x > 0 ? map1[x - 1] : 0) + (x < Wm1 ? map1[x + 1] : 0) + map1[W + x]) * 0.5 - map2[x];
                    vT *= damping;
                    map2[x] = vT > CLIPPING ? CLIPPING : (vT < -CLIPPING ? -CLIPPING : vT);
                    const bIdx = Hm1 * W + x;
                    let vB = ((x > 0 ? map1[bIdx - 1] : 0) + (x < Wm1 ? map1[bIdx + 1] : 0) + map1[bIdx - W]) * 0.5 - map2[bIdx];
                    vB *= damping;
                    map2[bIdx] = vB > CLIPPING ? CLIPPING : (vB < -CLIPPING ? -CLIPPING : vB);
                }
                for (let y = 1; y < Hm1; y++) {
                    const lIdx = y * W;
                    let vL = (map1[lIdx + 1] + map1[lIdx - W] + map1[lIdx + W]) * 0.5 - map2[lIdx];
                    vL *= damping;
                    map2[lIdx] = vL > CLIPPING ? CLIPPING : (vL < -CLIPPING ? -CLIPPING : vL);
                    const rIdx = lIdx + Wm1;
                    let vR = (map1[rIdx - 1] + map1[rIdx - W] + map1[rIdx + W]) * 0.5 - map2[rIdx];
                    vR *= damping;
                    map2[rIdx] = vR > CLIPPING ? CLIPPING : (vR < -CLIPPING ? -CLIPPING : vR);
                }

                const tmp = map1; map1 = map2; map2 = tmp;
                if (loop === SETTLE_LOOPS) {
                    allMaps[f] = new Float32Array(map1);
                }
            }
        }
        return allMaps;
    }

    function getWaterMaps(W, H, N, rainCount, damping, rainSeed, dropSpread) {
        const key = `${W}_${H}_${N}_${rainCount}_${damping.toFixed(4)}_${rainSeed}_${dropSpread.toFixed(2)}`;
        let maps = WATER_CACHE.get(key);
        if (!maps) {
            maps = simulateWater(W, H, N, rainCount, damping, rainSeed, dropSpread);
            WATER_CACHE.set(key, maps);
            if (WATER_CACHE.size > WATER_CACHE_LIMIT) {
                WATER_CACHE.delete(WATER_CACHE.keys().next().value);
            }
        }
        return maps;
    }

    function getGeoTable(D, portalR) {
        if (GEO_CACHE.D === D) return GEO_CACHE;
        const N = D * D;
        const inside   = new Uint8Array(N);
        const distFrac = new Float32Array(N);
        const sinBase  = new Float32Array(N);
        const cosBase  = new Float32Array(N);
        const rimLight = new Float32Array(N);
        const edgeFade = new Float32Array(N);
        const portalR2 = portalR * portalR;
        const invR = 1 / Math.max(1, portalR);

        for (let py = 0; py < D; py++) {
            const dy = py - portalR;
            const dy2 = dy * dy;
            const row = py * D;
            for (let px = 0; px < D; px++) {
                const dx = px - portalR;
                const d2 = dx * dx + dy2;
                const idx = row + px;
                if (d2 > portalR2) continue;
                inside[idx] = 1;
                const df = Math.sqrt(d2) * invR;
                distFrac[idx] = df;
                const phase = Math.atan2(dy, dx) * 3 + df * 8;
                sinBase[idx] = Math.sin(phase);
                cosBase[idx] = Math.cos(phase);
                rimLight[idx] = df > 0.78 ? Math.pow((df - 0.78) / 0.22, 1.8) * 0.55 : 0;
                edgeFade[idx] = df > 0.88 ? Math.max(0, 1 - (df - 0.88) / 0.12) : 1;
            }
        }
        GEO_CACHE.D = D;
        GEO_CACHE.inside = inside;
        GEO_CACHE.distFrac = distFrac;
        GEO_CACHE.sinBase = sinBase;
        GEO_CACHE.cosBase = cosBase;
        GEO_CACHE.rimLight = rimLight;
        GEO_CACHE.edgeFade = edgeFade;
        return GEO_CACHE;
    }

    function getBasePixels(D, portalR, color1, color2, color3, centralGlow, centralSize) {
        const key = `${D}|${color1}|${color2}|${color3}|${centralGlow.toFixed(3)}|${centralSize.toFixed(3)}`;
        if (BASE_CACHE.key === key && BASE_CACHE.pix) return BASE_CACHE.pix;
        const N = D * D;
        const pix = (BASE_CACHE.pix && BASE_CACHE.pix.length === N * 4)
            ? BASE_CACHE.pix
            : new Uint8ClampedArray(N * 4);
        const [r1, g1, b1] = parseHexRGB(color1);
        const [r2, g2, b2] = parseHexRGB(color2);
        const [r3, g3, b3] = parseHexRGB(color3);
        const invR = 1 / Math.max(1, portalR);
        const cgR = Math.max(1e-4, portalR * centralSize);
        const invCgR = 1 / cgR;
        const hasGlow = centralGlow > 0.01;
        const halfD = D * 0.5;

        for (let py = 0; py < D; py++) {
            const dy = py - halfD;
            const dy2 = dy * dy;
            const row = py * D;
            for (let px = 0; px < D; px++) {
                const dx = px - halfD;
                const d = Math.sqrt(dx * dx + dy2);
                // Matches radial gradient stops: 0 -> color1, 0.7 -> color2, 1 -> color2
                const u = d * invR;
                const tBg = u >= 0.7 ? 1 : (u / 0.7);
                let r = r1 + (r2 - r1) * tBg;
                let g = g1 + (g2 - g1) * tBg;
                let b = b1 + (b2 - b1) * tBg;

                if (hasGlow) {
                    const gu = d * invCgR;
                    if (gu < 1) {
                        const ga = gu < 0.4
                            ? centralGlow * (1 - 0.3 * (gu / 0.4))
                            : centralGlow * 0.7 * (1 - (gu - 0.4) / 0.6);
                        const invGa = 1 - ga;
                        r = r * invGa + r3 * ga;
                        g = g * invGa + g3 * ga;
                        b = b * invGa + b3 * ga;
                    }
                }
                const o = (row + px) << 2;
                pix[o]     = r;
                pix[o + 1] = g;
                pix[o + 2] = b;
                pix[o + 3] = 255;
            }
        }
        BASE_CACHE.key = key;
        BASE_CACHE.pix = pix;
        return pix;
    }

    function getOutImage(offCtx, D) {
        if (OUT_CACHE.D === D && OUT_CACHE.img) return OUT_CACHE.img;
        OUT_CACHE.D = D;
        OUT_CACHE.img = offCtx.createImageData(D, D);
        return OUT_CACHE.img;
    }

    window.__getPortalWaterMaps = getWaterMaps;
    window.__portalCaches = { getGeoTable, getBasePixels, getOutImage };
})();

function renderPortalFrame(ctx, w, h, frameIdx, totalFrames, params) {
    ctx.clearRect(0, 0, w, h);
    const cx = w * (params.centerX !== undefined ? params.centerX : 0.5);
    const cy = h * (params.centerY !== undefined ? params.centerY : 0.5);
    const minDim = Math.min(w, h);
    const opacity = params.opacity;

    const portalR = Math.max(2, Math.round(minDim * 0.5 * params.size * params.radius));
    const D = portalR * 2;

    const gridSize = Math.max(16, Math.round(params.gridSize));
    const rainCount = Math.max(1, Math.round(params.rainCount));
    const damping = Math.min(0.999, Math.max(0.7, params.damping));
    const rainSeed = Math.round(params.rainSeed);
    const dropSpread = Math.max(0, Math.min(1, params.dropSpread));
    const maps = window.__getPortalWaterMaps(
        gridSize, gridSize, totalFrames, rainCount, damping, rainSeed, dropSpread
    );
    const depthMap = maps[Math.max(0, Math.min(totalFrames - 1, frameIdx))];

    let off = window.__PORTAL_OFF;
    if (!off) {
        off = document.createElement('canvas');
        window.__PORTAL_OFF = off;
    }
    if (off.width !== D || off.height !== D) {
        off.width = D;
        off.height = D;
    }
    const offCtx = off.getContext('2d');

    // 1. Cached base gradient pixels (no GPU->CPU getImageData readback!)
    const { getGeoTable, getBasePixels, getOutImage } = window.__portalCaches;
    const basePix = getBasePixels(D, portalR, params.color1, params.color2, params.color3, params.centralGlow, params.centralSize);
    const geo = getGeoTable(D, portalR);
    const outImg = getOutImage(offCtx, D);
    const outPix = outImg.data;
    const { inside, distFrac, sinBase, cosBase, rimLight, edgeFade } = geo;

    const refrAmt = params.lightRefraction;
    const reflAmt = params.lightReflection;
    const gMax = gridSize - 1;
    const invD = gMax / Math.max(1, D - 1);
    const tLoop = frameIdx / Math.max(1, totalFrames);
    const swirlAng = tLoop * Math.PI * 4;
    const cosSwirlT = Math.cos(swirlAng);
    const sinSwirlT = Math.sin(swirlAng);
    const Dm1 = D - 1;

    // Precompute per-pixel X grid mapping once for the frame
    const fxArr = new Float32Array(D);
    const x0Arr = new Int32Array(D);
    const x1Arr = new Int32Array(D);
    const txArr = new Float32Array(D);
    for (let px = 0; px < D; px++) {
        const fx = px * invD;
        fxArr[px] = fx;
        const x0 = fx | 0;
        x0Arr[px] = x0;
        x1Arr[px] = x0 < gMax ? x0 + 1 : gMax;
        txArr[px] = fx - x0;
    }

    // Inline fast bilinear height sample
    const refrSlope = refrAmt * 1.45;
    const refrCenter = refrAmt * 0.45;
    const reflSlope = reflAmt * 3.2;
    const reflCenter = reflAmt * 1.15;

    for (let py = 0; py < D; py++) {
        const fy = py * invD;
        const y0 = fy | 0;
        const y1 = y0 < gMax ? y0 + 1 : gMax;
        const ty = fy - y0;
        const invTy = 1 - ty;
        const r0 = y0 * gridSize;
        const r1 = y1 * gridSize;

        // Vertical neighbors for finite-difference slope (fy +/- 0.65)
        const fyM = fy > 0.65 ? fy - 0.65 : 0;
        const fyP = fy + 0.65 < gMax ? fy + 0.65 : gMax;
        const yM0 = fyM | 0, yM1 = yM0 < gMax ? yM0 + 1 : gMax, tyM = fyM - yM0, invTyM = 1 - tyM;
        const yP0 = fyP | 0, yP1 = yP0 < gMax ? yP0 + 1 : gMax, tyP = fyP - yP0, invTyP = 1 - tyP;
        const rM0 = yM0 * gridSize, rM1 = yM1 * gridSize;
        const rP0 = yP0 * gridSize, rP1 = yP1 * gridSize;

        const row = py * D;
        for (let px = 0; px < D; px++) {
            const idx = row + px;
            const outIdx = idx << 2;
            if (!inside[idx]) {
                outPix[outIdx + 3] = 0;
                continue;
            }
            const x0 = x0Arr[px], x1 = x1Arr[px], tx = txArr[px], invTx = 1 - tx;
            const sC = (depthMap[r0 + x0] * invTx + depthMap[r0 + x1] * tx) * invTy
                     + (depthMap[r1 + x0] * invTx + depthMap[r1 + x1] * tx) * ty;

            const fx = fxArr[px];
            const fxM = fx > 0.65 ? fx - 0.65 : 0;
            const fxP = fx + 0.65 < gMax ? fx + 0.65 : gMax;
            const xM0 = fxM | 0, xM1 = xM0 < gMax ? xM0 + 1 : gMax, txM = fxM - xM0, invTxM = 1 - txM;
            const xP0 = fxP | 0, xP1 = xP0 < gMax ? xP0 + 1 : gMax, txP = fxP - xP0, invTxP = 1 - txP;

            const vXM = (depthMap[r0 + xM0] * invTxM + depthMap[r0 + xM1] * txM) * invTy
                      + (depthMap[r1 + xM0] * invTxM + depthMap[r1 + xM1] * txM) * ty;
            const vXP = (depthMap[r0 + xP0] * invTxP + depthMap[r0 + xP1] * txP) * invTy
                      + (depthMap[r1 + xP0] * invTxP + depthMap[r1 + xP1] * txP) * ty;
            const sX = vXP - vXM;

            const vYM = (depthMap[rM0 + x0] * invTx + depthMap[rM0 + x1] * tx) * invTyM
                      + (depthMap[rM1 + x0] * invTx + depthMap[rM1 + x1] * tx) * tyM;
            const vYP = (depthMap[rP0 + x0] * invTx + depthMap[rP0 + x1] * tx) * invTyP
                      + (depthMap[rP1 + x0] * invTx + depthMap[rP1 + x1] * tx) * tyP;
            const sY = vYP - vYM;

            // sin(phase - swirlAng) = sin(phase)*cos(swirlAng) - cos(phase)*sin(swirlAng)
            const swirl = (sinBase[idx] * cosSwirlT - cosBase[idx] * sinSwirlT) * 0.5 + 0.5;
            let xPix = (px + sX * refrSlope + sC * refrCenter + 0.5) | 0;
            let yPix = (py + sY * refrSlope + sC * refrCenter + 0.5) | 0;
            if (xPix < 0) xPix = 0; else if (xPix > Dm1) xPix = Dm1;
            if (yPix < 0) yPix = 0; else if (yPix > Dm1) yPix = Dm1;

            const inIdx = (yPix * D + xPix) << 2;
            const slopeMag = Math.sqrt(sX * sX + sY * sY);
            const absC = sC < 0 ? -sC : sC;
            let specular = slopeMag * reflSlope + absC * reflCenter + swirl * 0.14 * (1 - distFrac[idx] * 0.4);
            if (specular > 1.6) specular = 1.6;
            const rim = rimLight[idx];
            const boost = 1 + specular;
            let r = basePix[inIdx]     * boost + (specular * 45 + rim * 110);
            let g = basePix[inIdx + 1] * boost + (specular * 65 + rim * 150);
            let b = basePix[inIdx + 2] * boost + (specular * 95 + rim * 210);
            outPix[outIdx]     = r > 255 ? 255 : (r < 0 ? 0 : r);
            outPix[outIdx + 1] = g > 255 ? 255 : (g < 0 ? 0 : g);
            outPix[outIdx + 2] = b > 255 ? 255 : (b < 0 ? 0 : b);
            outPix[outIdx + 3] = (255 * edgeFade[idx]) | 0;
        }
    }
    offCtx.putImageData(outImg, 0, 0);

    // 3. Outer ethereal bloom halo + blit refracted mercury disc
    ctx.save();
    const haloR = portalR * 1.18;
    const hg = ctx.createRadialGradient(cx, cy, portalR * 0.78, cx, cy, haloR);
    hg.addColorStop(0,    hexWithAlpha(params.color1, opacity * 0.42));
    hg.addColorStop(0.55, hexWithAlpha(params.color1, opacity * 0.16));
    hg.addColorStop(1,    hexWithAlpha(params.color1, 0));
    ctx.fillStyle = hg;
    ctx.beginPath();
    ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
    ctx.fill();

    ctx.globalAlpha = opacity;
    ctx.drawImage(off, cx - portalR, cy - portalR);

    if (params.outerRing > 0.01) {
        const ringAlpha = opacity * params.outerRing;
        ctx.strokeStyle = hexWithAlpha(params.color3, ringAlpha * 0.85);
        ctx.lineWidth = Math.max(1.2, minDim * 0.016);
        ctx.beginPath();
        ctx.arc(cx, cy, portalR * 0.99, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = hexWithAlpha(params.color1, ringAlpha * 0.4);
        ctx.lineWidth = Math.max(3, minDim * 0.042);
        ctx.beginPath();
        ctx.arc(cx, cy, portalR * 1.01, 0, Math.PI * 2);
        ctx.stroke();
    }
    ctx.restore();
}

RR_ANIMATION_REGISTRY.push({
    categoryId:   'energy',
    id:           'portal',
    name:         'Portal',
    description:  'Stargate-style shimmering liquid event horizon driven by a real discrete-wave-equation water simulation. Concentric ripples refract and highlight a radial blue-silver gradient with a glowing centre.',
    defaultBlend: 'source-over',
    noRandomize: ['centerX', 'centerY', 'opacity'],
    params: [
        { key: 'color1', label: 'Center Color',
            description: 'Bright inner surface color (canonical: silver-blue).',
            type: 'color', default: '#90b8e0' },
        { key: 'color2', label: 'Outer Color',
            description: 'Deep outer rim color of the event horizon.',
            type: 'color', default: '#10243d' },
        { key: 'color3', label: 'Center Glow Color',
            description: 'Bright highlight color for the central glow and rim ring.',
            type: 'color', default: '#e8f4ff' },

        { key: 'size', label: 'Size',
            description: 'Overall portal size (fraction of half-frame).',
            type: 'slider', min: 0.1, randomMin: 0.35, max: 1.0, step: 0.01, default: 0.88 },
        { key: 'radius', label: 'Disc Radius',
            description: 'Portal disc radius within the size envelope.',
            type: 'slider', min: 0.3, max: 1.0, step: 0.01, default: 0.95 },

        ...SYMBOL3D_POSITION_PARAMS,

        { key: 'gridSize', label: 'Sim Resolution',
            description: 'Wave simulation grid resolution (cells per side). Higher = finer ripples, slower first-frame sim.',
            type: 'slider', min: 20, max: 96, step: 2, default: 48 },
        { key: 'rainCount', label: 'Ripple Drops',
            description: 'Number of wave-generating drops spaced across the loop. Higher = busier rippling surface.',
            type: 'slider', min: 1, max: 60, step: 1, default: 12 },
        { key: 'dropSpread', label: 'Drop Spread',
            description: 'How far from the centre drops land. 0 = pure concentric ripples from the centre; 1 = scattered rain across the whole portal.',
            type: 'slider', min: 0, max: 1, step: 0.02, default: 0.35 },
        { key: 'damping', label: 'Wave Damping',
            description: 'How long ripples persist before fading. Higher = longer-lasting overlapping rings.',
            type: 'slider', min: 0.78, max: 0.99, step: 0.005, default: 0.945 },
        { key: 'rainSeed', label: 'Pattern Seed',
            description: 'Seed for drop positions and strengths.',
            type: 'slider', min: 0, max: 100, step: 1, default: 7 },
        { key: 'lightRefraction', label: 'Refraction Strength',
            description: 'How strongly ripples displace the underlying surface image.',
            type: 'slider', min: 0, max: 20, step: 0.5, default: 8 },
        { key: 'lightReflection', label: 'Highlight Strength',
            description: 'How brightly ripple crests catch specular light.',
            type: 'slider', min: 0, max: 2.0, step: 0.05, default: 0.65 },
        { key: 'centralGlow', label: 'Center Glow',
            description: 'Brightness of the luminous central hotspot.',
            type: 'slider', min: 0, max: 1, step: 0.02, default: 0.6 },
        { key: 'centralSize', label: 'Center Glow Size',
            description: 'Radius of the central glow as a fraction of the disc.',
            type: 'slider', min: 0.1, max: 1.0, step: 0.02, default: 0.55 },
        { key: 'outerRing', label: 'Outer Rim Glow',
            description: 'Intensity of the glowing ring outlining the event horizon.',
            type: 'slider', min: 0, max: 1, step: 0.02, default: 0.35 },
        { key: 'opacity', label: 'Opacity',
            description: 'Overall opacity.',
            type: 'slider', min: 0.05, max: 1, step: 0.02, default: 1.0 }
    ],
    render: renderPortalFrame
});
