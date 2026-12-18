/**
 * Shadow — a black-hole/gravity-well effect with five layered visual
 * elements rendered back-to-front:
 *
 *   1. Gravity wave rings expanding outward from the event horizon. Each
 *      ring is polar-perturbed (not a perfect circle) so it reads as
 *      space distortion rather than a water ripple.
 *   2. Matter streaks spiraling inward toward the event horizon — each
 *      streak's radius shrinks while its angle accelerates near the
 *      center, giving the classic gravitational-accretion spiral.
 *   3. Einstein-ring halo: a soft radial gradient at the photon-sphere
 *      radius, lit by the accretion disk behind the horizon.
 *   4. Accretion disk: a thick bright annulus around the horizon with
 *      angular brightness modulation that rotates over time (mimics the
 *      Doppler-bright approaching side of the disk).
 *   5. Event horizon: solid dark disc on top.
 *
 * Designed as a single coherent black-hole gravity effect rather than a
 * collection of dark blobs — great for void-magic attacks, planar tears,
 * dimensional-rift abilities, etc.
 *
 * Depends on:
 *   hexWithAlpha, mixHexColors  (helpers/color.js)
 *   RR_ANIMATION_REGISTRY       (registry.js)
 *
 * Variety:
 *   - Classic black hole: bright orange disk, deep void center, slow rotation
 *   - Void well: purple halo, no accretion disk, lots of inward spirals
 *   - Gravity pulse: many waves, big reach, small event horizon
 *   - Singularity rift: tiny horizon, massive ring glow, high distortion
 *   - Tear in space: high wave distortion, low accretion brightness
 */
function renderShadowFrame(ctx, w, h, frameIdx, totalFrames, params) {
    ctx.clearRect(0, 0, w, h);
    const t = frameIdx / totalFrames;

    const minDim = Math.min(w, h);
    const centerX = (params.centerX != null) ? w * params.centerX : w * 0.5;
    const centerY = (params.centerY != null) ? h * params.centerY : h * 0.5;

    // True 3D: the gravity well lives on the XY plane (z=0). Every ring,
    // spiral streak, and disc is sampled as a polygon and projected so they
    // foreshorten to ellipses when tilted — the accretion disk seen
    // edge-on gives the classic Interstellar look.
    const radiusS = minDim * 0.5;
    const { transform: tfS, project: prS } = makeSymbol3DTransform(params, t, centerX, centerY, radiusS);
    const proj = (sx, sy, z = 0) => {
        const lx = (sx - centerX) / radiusS;
        const ly = (centerY - sy) / radiusS;
        return prS(tfS([lx, ly, z]));
    };
    // Helper: trace a polygon (closed) of N samples around the circle of
    // radius r at the gravity well's center.
    const traceDisc = (r, segs = 48, closed = true) => {
        ctx.beginPath();
        for (let k = 0; k <= segs; k++) {
            const a = (k / segs) * Math.PI * 2;
            const p = proj(centerX + Math.cos(a) * r, centerY + Math.sin(a) * r, 0);
            if (k === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        }
        if (closed) ctx.closePath();
    };

    const eventRadius = minDim * 0.5 * params.eventRadius;
    const accretionWidth = params.accretionWidth;
    const accretionCycles = Math.max(0, Math.round(params.accretionCycles));
    const haloIntensity = params.haloIntensity;
    const ringGlow = params.ringGlow;
    const waveCount = Math.max(0, Math.round(params.waveCount));
    const waveCycles = Math.max(1, Math.round(params.waveCycles));
    const waveReach = minDim * 0.5 * params.waveReach;
    const waveDistortion = params.waveDistortion;
    const spiralCount = Math.max(0, Math.round(params.spiralCount));
    const spiralCycles = Math.max(1, Math.round(params.spiralCycles));
    const spiralTightness = params.spiralTightness;
    const opacity = params.opacity;
    const color1 = params.color1;  // event horizon (dark)
    const color2 = params.color2;  // halo / gravity wave (mid)
    const color3 = params.color3;  // accretion disk hot color

    // --- 0. Ambient void miasma cloud ---
    const center = proj(centerX, centerY, 0);
    {
        const cloudR = Math.max(waveReach * 0.92, eventRadius * 2.8);
        const cg = ctx.createRadialGradient(center.x, center.y, eventRadius * 0.6, center.x, center.y, cloudR);
        cg.addColorStop(0,    hexWithAlpha(color2, opacity * 0.42));
        cg.addColorStop(0.45, hexWithAlpha(mixHexColors(color2, color1, 0.45), opacity * 0.24));
        cg.addColorStop(1,    hexWithAlpha(color2, 0));
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(center.x, center.y, cloudR, 0, Math.PI * 2);
        ctx.fill();
    }

    // --- 1. Gravity wave rings (bloomed multi-pass distortion ripples) ---
    const WAVE_SEGS = 72;
    const photonRadius = eventRadius * 1.45;
    for (let w_ = 0; w_ < waveCount; w_++) {
        const phaseOffset = w_ / Math.max(1, waveCount);
        const life = ((t * waveCycles + phaseOffset) % 1 + 1) % 1;
        const radius = photonRadius + life * (waveReach - photonRadius);
        if (radius <= photonRadius) continue;
        const a = opacity * Math.sin(life * Math.PI) * 0.72;
        if (a < 0.03) continue;
        const thickness = Math.max(1.2, minDim * 0.0045 * (1.2 + life * 1.6));
        const distAmp = radius * waveDistortion * 0.14 * life;
        const rotPhase = w_ * 1.7 + t * Math.PI * 2 * waveCycles;

        ctx.beginPath();
        for (let k = 0; k <= WAVE_SEGS; k++) {
            const ang = (k / WAVE_SEGS) * Math.PI * 2;
            const wob =
                distAmp * 0.6 * Math.sin(ang * 4 + rotPhase) +
                distAmp * 0.4 * Math.sin(ang * 6 - rotPhase * 1.3);
            const rr = radius + wob;
            const p = proj(centerX + Math.cos(ang) * rr, centerY + Math.sin(ang) * rr, 0);
            if (k === 0) ctx.moveTo(p.x, p.y);
            else ctx.lineTo(p.x, p.y);
        }
        ctx.closePath();
        ctx.lineJoin = 'round';
        ctx.strokeStyle = hexWithAlpha(color2, a * 0.26);
        ctx.lineWidth = thickness * 3.8;
        ctx.stroke();
        ctx.strokeStyle = hexWithAlpha(mixHexColors(color2, color3, (1 - life) * 0.45), a * 0.85);
        ctx.lineWidth = thickness;
        ctx.stroke();
    }

    // --- 2. Inward-spiraling glowing void tendrils ---
    for (let s = 0; s < spiralCount; s++) {
        const sA = Math.sin(s * 12.9898) * 43758.5453; const rA = sA - Math.floor(sA);
        const sB = Math.sin(s * 78.233)  * 43758.5453; const rB = sB - Math.floor(sB);
        const sC = Math.sin(s * 39.346)  * 43758.5453; const rC = sC - Math.floor(sC);

        const phaseOffset = s / Math.max(1, spiralCount);
        const life = ((t * spiralCycles + phaseOffset) % 1 + 1) % 1;
        const startR = waveReach * (0.55 + 0.45 * rA);
        const inFall = (lf, p) => 1 - Math.pow(1 - lf, 1 + 2 * p);
        const startAng = rB * Math.PI * 2;
        const sweepMul = 1 + rC * 0.6;
        const a = opacity * Math.sin(life * Math.PI) * 0.92;
        if (a < 0.03) continue;

        const pts = [];
        const tailSteps = 6;
        for (let k = 0; k <= tailSteps; k++) {
            const lf = Math.max(0, life - (1 - k / tailSteps) * 0.14);
            const fall = inFall(lf, spiralTightness);
            const rad = startR * (1 - fall) + eventRadius * 0.92 * fall;
            const ang = startAng + lf * Math.PI * 4 * spiralTightness * sweepMul;
            pts.push(proj(centerX + Math.cos(ang) * rad, centerY + Math.sin(ang) * rad, 0));
        }
        const col = mixHexColors(color2, color3, Math.min(1, life * 1.45));
        const sg = ctx.createLinearGradient(pts[0].x, pts[0].y, pts[tailSteps].x, pts[tailSteps].y);
        sg.addColorStop(0, hexWithAlpha(color2, 0));
        sg.addColorStop(0.55, hexWithAlpha(col, a * 0.72));
        sg.addColorStop(1, hexWithAlpha('#ffffff', a * 0.9));
        ctx.strokeStyle = sg;
        ctx.lineWidth = Math.max(1.2, minDim * 0.008 * (0.65 + 0.65 * (1 - life)));
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(pts[0].x, pts[0].y);
        for (let k = 1; k <= tailSteps; k++) ctx.lineTo(pts[k].x, pts[k].y);
        ctx.stroke();
    }

    // --- 3. Einstein-ring glow halo ---
    if (ringGlow > 0.01) {
        const haloOuter = eventRadius * (1.2 + 1.15 * ringGlow);
        const halo = ctx.createRadialGradient(
            center.x, center.y, eventRadius * 0.78,
            center.x, center.y, haloOuter
        );
        halo.addColorStop(0,    hexWithAlpha('#ffffff', opacity * ringGlow * 0.75));
        halo.addColorStop(0.28, hexWithAlpha(color3,    opacity * ringGlow * 0.72));
        halo.addColorStop(0.62, hexWithAlpha(color2,    opacity * ringGlow * 0.42));
        halo.addColorStop(1,    hexWithAlpha(color2,    0));
        ctx.fillStyle = halo;
        traceDisc(haloOuter, 56);
        ctx.fill();
    }

    // --- 4. Accretion disk ---
    if (haloIntensity > 0.01 && accretionWidth > 0.01) {
        const diskInner = eventRadius * 1.02;
        const diskOuter = eventRadius * (1 + accretionWidth * 1.25);
        const diskMid = (diskInner + diskOuter) * 0.5;
        const diskThickness = diskOuter - diskInner;
        const diskRotation = t * Math.PI * 2 * accretionCycles;
        const DISK_SEGS = 64;
        for (let k = 0; k < DISK_SEGS; k++) {
            const a0 = (k / DISK_SEGS) * Math.PI * 2;
            const a1 = ((k + 1.15) / DISK_SEGS) * Math.PI * 2;
            const angMid = (a0 + a1) * 0.5;
            const dopper = Math.sin(angMid - diskRotation);
            const bright = 0.30 + 0.70 * Math.max(0, dopper);
            const a = opacity * haloIntensity * bright;
            const col = (dopper > 0.45) ? mixHexColors(color3, '#ffffff', (dopper - 0.45) * 1.1) : (dopper > 0 ? color3 : mixHexColors(color2, color3, 0.38));
            const SUB = 4;
            ctx.beginPath();
            for (let s = 0; s <= SUB; s++) {
                const ang = a0 + (s / SUB) * (a1 - a0);
                const p = proj(centerX + Math.cos(ang) * diskMid,
                               centerY + Math.sin(ang) * diskMid, 0);
                if (s === 0) ctx.moveTo(p.x, p.y);
                else ctx.lineTo(p.x, p.y);
            }
            ctx.lineCap = 'round';
            ctx.strokeStyle = hexWithAlpha(color2, a * 0.35);
            ctx.lineWidth = diskThickness * 1.75;
            ctx.stroke();
            ctx.strokeStyle = hexWithAlpha(col, a);
            ctx.lineWidth = diskThickness * 0.85;
            ctx.stroke();
        }
    }

    // --- 5. Event horizon (solid dark void core + incandescent inner rim) ---
    ctx.fillStyle = hexWithAlpha(color1, opacity);
    traceDisc(eventRadius, 56);
    ctx.fill();

    if (ringGlow > 0.01) {
        ctx.strokeStyle = hexWithAlpha(mixHexColors(color3, '#ffffff', 0.45), opacity * ringGlow * 0.85);
        ctx.lineWidth = Math.max(1.2, minDim * 0.008);
        traceDisc(eventRadius * 1.03, 56);
        ctx.stroke();
    }
}

RR_ANIMATION_REGISTRY.push({
    categoryId:   'elements',
    id:           'shadow',
    name:         'Shadow',
    description:  'A black-hole / gravity-well effect: event horizon, rotating accretion disk, Einstein-ring halo, polar-distorted gravity waves, and matter spiraling inward toward the singularity.',
    defaultBlend: 'source-over',
    noRandomize: ['centerX', 'centerY', 'opacity'],
    params: [
        { key: 'color1', label: 'Event Horizon',
            description: 'Color of the central void/singularity. Pure black or very deep purple/blue for classic look.',
            type: 'color', default: '#050008' },
        { key: 'color2', label: 'Halo / Wave Color',
            description: 'Cooler color used for outer halo and gravity wave rings.',
            type: 'color', default: '#7030c0' },
        { key: 'color3', label: 'Accretion Bright',
            description: 'Hot bright color of the accretion disk and infalling matter at peak.',
            type: 'color', default: '#ffc060' },
        ...SYMBOL3D_POSITION_PARAMS,
        { key: 'eventRadius', label: 'Event Horizon Radius',
            description: 'Size of the central black void (fraction of half-frame).',
            type: 'slider', min: 0.03, max: 0.5, step: 0.01, default: 0.15 },
        { key: 'accretionWidth', label: 'Accretion Disk Width',
            description: 'Thickness of the bright disk around the horizon (fraction of event radius). 0 = no disk.',
            type: 'slider', min: 0, max: 1.5, step: 0.05, default: 0.5 },
        { key: 'accretionCycles', label: 'Disk Rotation Cycles',
            description: 'How many times the bright Doppler side rotates around the disk per loop. 0 = stationary. Integer for seamless loop.',
            type: 'slider', min: 0, max: 6, step: 1, default: 2 },
        { key: 'haloIntensity', label: 'Disk Brightness',
            description: 'Brightness of the accretion disk.',
            type: 'slider', min: 0, max: 1.5, step: 0.05, default: 0.9 },
        { key: 'ringGlow', label: 'Halo Glow',
            description: 'Soft Einstein-ring halo around the event horizon.',
            type: 'slider', min: 0, max: 1.5, step: 0.05, default: 0.75 },
        { key: 'waveCount', label: 'Gravity Waves',
            description: 'How many distorted ripple rings are expanding outward at once. 0 disables.',
            type: 'slider', min: 0, max: 16, step: 1, default: 4 },
        { key: 'waveCycles', label: 'Wave Cycles',
            description: 'How many full wave lifecycles complete per loop. Integer for seamless loop.',
            type: 'slider', min: 1, max: 6, step: 1, default: 2 },
        { key: 'waveReach', label: 'Wave Reach',
            description: 'How far the gravity waves expand from the center (fraction of half-frame).',
            type: 'slider', min: 0.2, max: 1.5, step: 0.05, default: 1.0 },
        { key: 'waveDistortion', label: 'Wave Distortion',
            description: 'Polar perturbation of the wave rings. 0 = clean circles, 1 = heavy space-warp.',
            type: 'slider', min: 0, max: 1, step: 0.05, default: 0.3 },
        { key: 'spiralCount', label: 'Infalling Streaks',
            description: 'Number of matter streaks spiraling inward toward the horizon. 0 disables.',
            type: 'slider', min: 0, max: 40, step: 1, default: 16 },
        { key: 'spiralCycles', label: 'Spiral Cycles',
            description: 'How many full infall lifecycles complete per loop. Integer for seamless loop.',
            type: 'slider', min: 1, max: 6, step: 1, default: 2 },
        { key: 'spiralTightness', label: 'Spiral Tightness',
            description: 'How rapidly the streaks accelerate as they approach the horizon. Low = lazy spiral, high = sudden plunge.',
            type: 'slider', min: 0.5, max: 4, step: 0.1, default: 1.8 },
        ...SYMBOL3D_ROTATION_PARAMS,
        { key: 'opacity', label: 'Opacity',
            description: 'Overall opacity multiplier.',
            type: 'slider', min: 0, max: 1, step: 0.05, default: 1.0 }
    ],
    render: renderShadowFrame
});
