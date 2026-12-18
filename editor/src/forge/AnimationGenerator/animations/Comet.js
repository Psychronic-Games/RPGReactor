(function () {
    function renderCometFrame(ctx, w, h, frameIdx, totalFrames, params) {
        const t = frameIdx / totalFrames;
        ctx.clearRect(0, 0, w, h);

        const coreColor     = params.coreColor    ?? '#ffeeaa';
        const tailColor     = params.tailColor    ?? '#4466ff';
        const angle         = params.angle        ?? -30;
        const headRadius    = params.headRadius   ?? 10;
        const tailLength    = params.tailLength   ?? 0.6;
        const tailOpacity   = params.tailOpacity  ?? 0.8;
        const sparkleCount  = params.sparkleCount ?? 20;

        const angleRad = angle * Math.PI / 180;
        const dirLX = Math.cos(angleRad);
        const dirLZ = -Math.sin(angleRad);

        const effectRadius = Math.min(w, h) * 0.5;
        const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
        const proj3 = (lx, ly, lz) => {
            const r = transform([lx, ly, lz]);
            const d = 3.5;
            const dz = d - r[2];
            const s = dz > 0.15 ? d / dz : d / 0.15;
            return { x: w*0.5 + r[0] * effectRadius * s, y: h*0.5 - r[1] * effectRadius * s, z: r[2] };
        };

        const headLX = dirLX * (t - 0.5) * 1.45;
        const headLZ = dirLZ * (t - 0.5) * 1.45;
        const headP  = proj3(headLX, 0, headLZ);
        const perpLX = -dirLZ;
        const perpLZ =  dirLX;
        const tailLen = Math.max(0.25, tailLength * 1.55);
        const hotCore = mixHexColors(coreColor, '#ffffff', 0.65);

        // --- 1. Sweeping Dual Tail: wide glowing dust plume + crisp straight ion stream ---
        const tailTip = proj3(headLX - dirLX * tailLen, 0, headLZ - dirLZ * tailLen);
        const dustTip = proj3(headLX - dirLX * tailLen * 0.92 + perpLX * tailLen * 0.14, 0, headLZ - dirLZ * tailLen * 0.92 + perpLZ * tailLen * 0.14);
        const dx = tailTip.x - headP.x, dy = tailTip.y - headP.y;
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist, ny = dx / dist;

        // Broad curved golden dust tail
        {
            const dg = ctx.createLinearGradient(headP.x, headP.y, dustTip.x, dustTip.y);
            dg.addColorStop(0,    hexWithAlpha(coreColor, tailOpacity * 0.72));
            dg.addColorStop(0.35, hexWithAlpha(mixHexColors(coreColor, tailColor, 0.45), tailOpacity * 0.42));
            dg.addColorStop(1,    hexWithAlpha(tailColor, 0));
            ctx.fillStyle = dg;
            ctx.beginPath();
            ctx.moveTo(headP.x + nx * headRadius * 0.75, headP.y + ny * headRadius * 0.75);
            ctx.lineTo(dustTip.x + nx * headRadius * 2.2, dustTip.y + ny * headRadius * 2.2);
            ctx.lineTo(dustTip.x - nx * headRadius * 1.4, dustTip.y - ny * headRadius * 1.4);
            ctx.lineTo(headP.x - nx * headRadius * 0.75, headP.y - ny * headRadius * 0.75);
            ctx.closePath();
            ctx.fill();
        }
        // Crisp narrow high-energy ion plasma tail
        {
            const ig = ctx.createLinearGradient(headP.x, headP.y, tailTip.x, tailTip.y);
            ig.addColorStop(0,    hexWithAlpha('#ffffff', tailOpacity * 0.95));
            ig.addColorStop(0.25, hexWithAlpha(tailColor, tailOpacity * 0.85));
            ig.addColorStop(0.75, hexWithAlpha(tailColor, tailOpacity * 0.28));
            ig.addColorStop(1,    hexWithAlpha(tailColor, 0));
            ctx.fillStyle = ig;
            ctx.beginPath();
            ctx.moveTo(headP.x + nx * headRadius * 0.45, headP.y + ny * headRadius * 0.45);
            ctx.lineTo(tailTip.x, tailTip.y);
            ctx.lineTo(headP.x - nx * headRadius * 0.45, headP.y - ny * headRadius * 0.45);
            ctx.closePath();
            ctx.fill();
        }

        // --- 2. Glittering cross-star debris sparkles along wake ---
        for (let i = 0; i < sparkleCount; i++) {
            const seed = Math.sin(i * 127.1 + 311.7) * 43758.5453;
            const r1 = seed - Math.floor(seed);
            const frac = ((i + 0.5) / Math.max(1, sparkleCount) + t * 2) % 1;
            const spread = (headRadius / effectRadius) * (1.2 + frac * 3.8);
            const perpOff = Math.sin(i * 2.39 + frac * 4) * spread;
            const sp = proj3(
                headLX - dirLX * frac * tailLen + perpLX * perpOff,
                0,
                headLZ - dirLZ * frac * tailLen + perpLZ * perpOff
            );
            const twinkle = 0.45 + 0.55 * Math.sin(t * Math.PI * 2 * 3 + i * 2.1);
            const alpha = Math.pow(1 - frac, 1.1) * twinkle * 0.95;
            const sz = Math.max(1, headRadius * (0.14 + 0.22 * r1) * (1 - frac * 0.5));
            const sg = ctx.createRadialGradient(sp.x, sp.y, 0, sp.x, sp.y, sz * 2.2);
            sg.addColorStop(0, hexWithAlpha('#ffffff', alpha));
            sg.addColorStop(0.45, hexWithAlpha(i % 3 === 0 ? tailColor : coreColor, alpha * 0.7));
            sg.addColorStop(1, hexWithAlpha(tailColor, 0));
            ctx.fillStyle = sg;
            ctx.beginPath();
            ctx.arc(sp.x, sp.y, sz * 2.2, 0, Math.PI * 2);
            ctx.fill();
            if (r1 > 0.65) {
                ctx.strokeStyle = hexWithAlpha('#ffffff', alpha * 0.8);
                ctx.lineWidth = 0.8;
                ctx.beginPath();
                ctx.moveTo(sp.x - sz * 2.2, sp.y); ctx.lineTo(sp.x + sz * 2.2, sp.y);
                ctx.moveTo(sp.x, sp.y - sz * 2.2); ctx.lineTo(sp.x, sp.y + sz * 2.2);
                ctx.stroke();
            }
        }

        // --- 3. Multi-layered Comet Coma + Crisp 4-Point Star Flare ---
        const comaR = headRadius * 3.2;
        const cg = ctx.createRadialGradient(headP.x, headP.y, 0, headP.x, headP.y, comaR);
        cg.addColorStop(0,    hexWithAlpha('#ffffff', 1.0));
        cg.addColorStop(0.22, hexWithAlpha(hotCore,   0.92));
        cg.addColorStop(0.48, hexWithAlpha(coreColor, 0.52));
        cg.addColorStop(0.78, hexWithAlpha(tailColor, 0.18));
        cg.addColorStop(1,    hexWithAlpha(tailColor, 0));
        ctx.fillStyle = cg;
        ctx.beginPath();
        ctx.arc(headP.x, headP.y, comaR, 0, Math.PI * 2);
        ctx.fill();

        // Crisp 4-point lens flare on nucleus
        const fl = headRadius * 2.6;
        const fw = headRadius * 0.24;
        ctx.fillStyle = hexWithAlpha('#ffffff', 0.92);
        ctx.beginPath();
        ctx.moveTo(headP.x, headP.y - fl); ctx.lineTo(headP.x + fw, headP.y - fw);
        ctx.lineTo(headP.x + fl, headP.y); ctx.lineTo(headP.x + fw, headP.y + fw);
        ctx.lineTo(headP.x, headP.y + fl); ctx.lineTo(headP.x - fw, headP.y + fw);
        ctx.lineTo(headP.x - fl, headP.y); ctx.lineTo(headP.x - fw, headP.y - fw);
        ctx.closePath();
        ctx.fill();
    }

    RR_ANIMATION_REGISTRY.push({
        id:           'comet',
        name:         'Comet',
        categoryId:   'elements',
        defaultBlend: 'lighter',
        description:  'Streaking comet with a glowing nucleus, tapered particle tail, and sparkling debris trail.',
        noRandomize:  [],
        params: [
            { key: 'coreColor',    label: 'Core Color',    type: 'color',  default: '#ffeeaa' },
            { key: 'tailColor',    label: 'Tail Color',    type: 'color',  default: '#4466ff' },
            { key: 'angle',        label: 'Angle (deg)',   type: 'slider', min: -180, max: 180, step: 5,    default: -30 },
            { key: 'headRadius',   label: 'Head Radius',   type: 'slider', min: 2,    max: 30,  step: 1,    default: 10  },
            { key: 'tailLength',   label: 'Tail Length',   type: 'slider', min: 0.1,  max: 1.5, step: 0.05, default: 0.6 },
            { key: 'tailOpacity',  label: 'Tail Opacity',  type: 'slider', min: 0,    max: 1,   step: 0.05, default: 0.8 },
            { key: 'sparkleCount', label: 'Sparkles',      type: 'slider', min: 0,    max: 40,  step: 1,    default: 20  },
            ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -60 } : p),
        ],
        render: renderCometFrame,
    });
}());
