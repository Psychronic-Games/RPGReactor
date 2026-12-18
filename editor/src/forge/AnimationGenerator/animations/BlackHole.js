(function () {
  function renderBlackHoleFrame(ctx, w, h, frameIdx, totalFrames, params) {
    const t = frameIdx / totalFrames;
    ctx.clearRect(0, 0, w, h);

    const cx = w * params.centerX;
    const cy = h * params.centerY;
    const actualRadius = Math.min(w, h) * 0.5 * params.diskRadius;
    const effectRadius = actualRadius;
    const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
    const proj3 = (lx, ly, lz) => {
      const r = transform([lx, ly, lz]);
      const d = 3.5;
      const dz = d - r[2];
      const s = dz > 0.15 ? d / dz : d / 0.15;
      return { x: cx + r[0] * effectRadius * s, y: cy - r[1] * effectRadius * s, z: r[2] };
    };

    const rotationCycles = Math.round(params.rotationCycles);
    const diskAngle = t * Math.PI * 2 * rotationCycles;
    const alpha = params.diskBrightness;
    const lensArcs = Math.round(params.lensArcs);
    const particleCount = Math.round(params.particleCount);
    const diskCol = params.diskColor;
    const lensCol = params.lensColor;
    const hotCol  = mixHexColors(diskCol, '#ffffff', 0.65);
    const deepCol = mixHexColors(diskCol, '#2b0618', 0.65);
    const center  = proj3(0, 0, 0);
    const horizonR = 0.36;

    // 1. Ambient gravitational glow behind singularity
    {
      const g = ctx.createRadialGradient(center.x, center.y, effectRadius * 0.25, center.x, center.y, effectRadius * 1.45);
      g.addColorStop(0,    hexWithAlpha(hotCol,  0.32 * alpha));
      g.addColorStop(0.45, hexWithAlpha(diskCol, 0.22 * alpha));
      g.addColorStop(0.8,  hexWithAlpha(deepCol, 0.08 * alpha));
      g.addColorStop(1,    hexWithAlpha(deepCol, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(center.x, center.y, effectRadius * 1.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // Pre-parse disk RGB once per frame to avoid per-segment hex parsing
    const parseRGB = (hex) => {
      const s = String(hex || '#ffffff').replace('#', '');
      return [parseInt(s.slice(0, 2), 16) || 0, parseInt(s.slice(2, 4), 16) || 0, parseInt(s.slice(4, 6), 16) || 0];
    };
    const dRGB = parseRGB(diskCol);
    const kRGB = parseRGB(deepCol);

    // Pre-project all accretion disk ring points once and reuse across back + front passes
    const DISK_RINGS = 8;
    const DISK_SEGS = 48;
    const ringPts = new Array(DISK_RINGS);
    for (let ri = 0; ri < DISK_RINGS; ri++) {
      const u = ri / (DISK_RINGS - 1);
      const rLocal = horizonR * 1.12 + u * (1.02 - horizonR * 1.12);
      const pts = new Array(DISK_SEGS + 1);
      for (let s = 0; s <= DISK_SEGS; s++) {
        const a = (s / DISK_SEGS) * Math.PI * 2;
        pts[s] = proj3(Math.cos(a) * rLocal, 0, Math.sin(a) * rLocal);
      }
      ringPts[ri] = pts;
    }

    // Helper: draw swirling orbital plasma filaments in the accretion plane (split back vs front of sphere)
    const drawDiskHalf = (wantFront) => {
      ctx.save();
      ctx.lineCap = 'round';
      for (let ri = 0; ri < DISK_RINGS; ri++) {
        const u = ri / (DISK_RINGS - 1);
        const speedMul = 1 + Math.round((1 - u) * 2);
        const ringPhase = diskAngle * speedMul + ri * 1.37;
        const baseW = Math.max(1.2, effectRadius * (0.052 - u * 0.025));
        const pts = ringPts[ri];
        for (let s = 0; s < DISK_SEGS; s++) {
          const p0 = pts[s];
          const p1 = pts[s + 1];
          const midZ = (p0.z + p1.z) * 0.5;
          if (wantFront ? (midZ < 0) : (midZ >= 0)) continue;
          const am = ((s + 0.5) / DISK_SEGS) * Math.PI * 2;
          const swirl = 0.45 + 0.55 * Math.sin(am * 3 - ringPhase) * Math.cos(am * 2 + ringPhase * 0.5 + u * 4);
          const doppler = 0.62 + 0.38 * Math.cos(am + 0.6);
          const segA = alpha * (1 - u * 0.55) * (0.28 + 0.72 * swirl) * doppler;
          if (segA <= 0.02) continue;
          let heat = (1 - u * 0.85) * (0.55 + 0.45 * swirl) * doppler;
          if (heat < 0) heat = 0; else if (heat > 1) heat = 1;
          let cr, cg, cb;
          if (heat > 0.62) {
            const f = ((heat - 0.62) / 0.38) * 0.82;
            cr = (dRGB[0] + (255 - dRGB[0]) * f) | 0;
            cg = (dRGB[1] + (255 - dRGB[1]) * f) | 0;
            cb = (dRGB[2] + (255 - dRGB[2]) * f) | 0;
          } else {
            const f = heat / 0.62;
            cr = (kRGB[0] + (dRGB[0] - kRGB[0]) * f) | 0;
            cg = (kRGB[1] + (dRGB[1] - kRGB[1]) * f) | 0;
            cb = (kRGB[2] + (dRGB[2] - kRGB[2]) * f) | 0;
          }
          ctx.strokeStyle = `rgba(${cr},${cg},${cb},${(segA > 1 ? 1 : segA).toFixed(3)})`;
          ctx.lineWidth = baseW * (0.7 + 0.5 * swirl);
          ctx.beginPath();
          ctx.moveTo(p0.x, p0.y);
          ctx.lineTo(p1.x, p1.y);
          ctx.stroke();
        }
      }
      ctx.restore();
    };

    // 2. Back half of accretion disk (behind event horizon)
    drawDiskHalf(false);

    // 3. True 3D Gravitational Lensing Arches (light bent OVER and UNDER the event horizon)
    if (lensArcs > 0) {
      const arcN = 48;
      ctx.save();
      ctx.lineCap = 'round';
      for (let i = 0; i < lensArcs; i++) {
        const sign = i % 2 === 0 ? 1 : -1;
        const layer = Math.floor(i / 2);
        const rArch = horizonR * (1.08 + layer * 0.14);
        const pulse = 0.68 + 0.32 * Math.sin(t * Math.PI * 2 * rotationCycles + i * 1.5);
        const col = i < 2 ? hotCol : lensCol;
        const archAlpha = alpha * pulse * (0.78 - layer * 0.16);
        if (archAlpha <= 0.02) continue;
        ctx.beginPath();
        for (let j = 0; j <= arcN; j++) {
          const ang = (j / arcN) * Math.PI; // 0..pi arches over/under in XY plane
          const p = proj3(Math.cos(ang) * rArch, sign * Math.sin(ang) * rArch * 0.92, -0.05);
          if (j === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
        }
        ctx.strokeStyle = hexWithAlpha(diskCol, archAlpha * 0.35);
        ctx.lineWidth = Math.max(3, effectRadius * 0.09);
        ctx.stroke();
        ctx.strokeStyle = hexWithAlpha(col, archAlpha * 0.85);
        ctx.lineWidth = Math.max(1.2, effectRadius * 0.026);
        ctx.stroke();
      }
      ctx.restore();
    }

    // 4. Relativistic Polar Jets (soft tapered cones + glowing spiraling particles)
    {
      const halfCount = particleCount > 0 ? Math.max(1, Math.floor(particleCount / 2)) : 0;
      for (const dirY of [1, -1]) {
        const tip = proj3(0, dirY * 1.45, 0);
        const base = proj3(0, dirY * horizonR * 0.85, 0);
        const dx = tip.x - base.x, dy = tip.y - base.y;
        const len = Math.hypot(dx, dy) || 1;
        const px = -dy / len, py = dx / len;
        const wBase = effectRadius * 0.07, wTip = effectRadius * 0.22;
        const jg = ctx.createLinearGradient(base.x, base.y, tip.x, tip.y);
        jg.addColorStop(0,    hexWithAlpha('#ffffff', 0.42 * alpha));
        jg.addColorStop(0.28, hexWithAlpha(lensCol,   0.26 * alpha));
        jg.addColorStop(1,    hexWithAlpha(lensCol,   0));
        ctx.fillStyle = jg;
        ctx.beginPath();
        ctx.moveTo(base.x - px * wBase, base.y - py * wBase);
        ctx.lineTo(tip.x  - px * wTip,  tip.y  - py * wTip);
        ctx.lineTo(tip.x  + px * wTip,  tip.y  + py * wTip);
        ctx.lineTo(base.x + px * wBase, base.y + py * wBase);
        ctx.closePath();
        ctx.fill();

        for (let j = 0; j < halfCount; j++) {
          const life = ((t * rotationCycles + j / Math.max(1, halfCount)) % 1 + 1) % 1;
          const spirA = life * Math.PI * 5 + j * 1.7 + diskAngle;
          const rad = 0.03 + life * 0.14;
          const p = proj3(Math.cos(spirA) * rad, dirY * (horizonR * 0.9 + life * 1.15), Math.sin(spirA) * rad);
          const jAlpha = Math.sin(life * Math.PI) * 0.85 * alpha;
          const sz = Math.max(1, (1 - life * 0.6) * effectRadius * 0.038);
          const pg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, sz * 2);
          pg.addColorStop(0, hexWithAlpha('#ffffff', jAlpha));
          pg.addColorStop(0.5, hexWithAlpha(lensCol, jAlpha * 0.7));
          pg.addColorStop(1, hexWithAlpha(lensCol, 0));
          ctx.fillStyle = pg;
          ctx.beginPath();
          ctx.arc(p.x, p.y, sz * 2, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 5. Spherical Event Horizon + Razor-Sharp White-Hot Photon Ring
    {
      const hrPx = effectRadius * horizonR * (3.5 / (3.5 - center.z));
      // Outer photon-ring bloom
      const prg = ctx.createRadialGradient(center.x, center.y, hrPx * 0.92, center.x, center.y, hrPx * 1.38);
      prg.addColorStop(0,    hexWithAlpha('#ffffff', 0.92 * alpha));
      prg.addColorStop(0.28, hexWithAlpha(hotCol,    0.75 * alpha));
      prg.addColorStop(0.65, hexWithAlpha(diskCol,   0.25 * alpha));
      prg.addColorStop(1,    hexWithAlpha(diskCol,   0));
      ctx.fillStyle = prg;
      ctx.beginPath();
      ctx.arc(center.x, center.y, hrPx * 1.38, 0, Math.PI * 2);
      ctx.fill();
      // Pitch-black shadow sphere
      ctx.fillStyle = '#000000';
      ctx.beginPath();
      ctx.arc(center.x, center.y, hrPx, 0, Math.PI * 2);
      ctx.fill();
      // Crisp bright Einstein photon ring on rim
      ctx.strokeStyle = hexWithAlpha('#ffffff', 0.88 * alpha);
      ctx.lineWidth = Math.max(1.2, hrPx * 0.055);
      ctx.beginPath();
      ctx.arc(center.x, center.y, hrPx * 1.02, 0, Math.PI * 2);
      ctx.stroke();
    }

    // 6. Front half of accretion disk (crossing IN FRONT of the black sphere!)
    drawDiskHalf(true);

    // 7. Infalling glowing orbital streaks
    for (let i = 0; i < particleCount; i++) {
      const phase = i / Math.max(1, particleCount);
      const orbit = ((t * rotationCycles * 2 + phase) % 1 + 1) % 1;
      const rNow = 1.06 - orbit * (1.06 - horizonR * 1.05);
      const rPrev = Math.min(1.08, rNow + 0.06);
      const aNow = orbit * Math.PI * 3.5 + phase * Math.PI * 2 + diskAngle;
      const aPrev = aNow - 0.22;
      const p0 = proj3(Math.cos(aPrev) * rPrev, 0, Math.sin(aPrev) * rPrev);
      const p1 = proj3(Math.cos(aNow) * rNow, 0, Math.sin(aNow) * rNow);
      const pAlpha = Math.sin(orbit * Math.PI) * 0.85 * alpha;
      if (pAlpha <= 0.02) continue;
      const sg = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      sg.addColorStop(0, hexWithAlpha(diskCol, 0));
      sg.addColorStop(1, hexWithAlpha('#ffffff', pAlpha));
      ctx.strokeStyle = sg;
      ctx.lineWidth = Math.max(1, effectRadius * 0.024 * (1 - orbit * 0.4));
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }
  }

  RR_ANIMATION_REGISTRY.push({
    id:           'black-hole',
    name: 'Black Hole',
    categoryId: 'energy',
    defaultBlend: 'source-over',
    description: 'Dark singularity with a rotating accretion disk, gravitational lensing arcs, and spiraling particle jets.',
    render: renderBlackHoleFrame,
    params: [
      { key: 'diskColor',       label: 'Disk Color',       type: 'color',  default: '#ff8833' },
      { key: 'lensColor',       label: 'Lens Color',       type: 'color',  default: '#ffffff' },
      { key: 'centerX',         label: 'Center X',         type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'centerY',         label: 'Center Y',         type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'diskRadius',      label: 'Disk Radius',      type: 'slider', min: 0.1, max: 0.6, step: 0.02, default: 0.35 },
      { key: 'rotationCycles',  label: 'Rotation Cycles',  type: 'slider', min: 1,   max: 6,   step: 1,    default: 2    },
      { key: 'lensArcs',        label: 'Lens Arcs',        type: 'slider', min: 1,   max: 6,   step: 1,    default: 3    },
      { key: 'particleCount',   label: 'Particle Count',   type: 'slider', min: 0,   max: 50,  step: 1,    default: 20   },
      { key: 'diskBrightness',  label: 'Disk Brightness',  type: 'slider', min: 0.1, max: 1,   step: 0.05, default: 0.8  },
      ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -60 } : p)
    ],
    noRandomize: ['centerX', 'centerY']
  });
})();
