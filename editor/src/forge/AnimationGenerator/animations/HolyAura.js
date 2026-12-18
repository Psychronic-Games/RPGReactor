(function () {
  function renderHolyAuraFrame(ctx, w, h, frameIdx, totalFrames, params) {
    const t = frameIdx / totalFrames;
    ctx.clearRect(0, 0, w, h);

    const cx = w * params.centerX;
    const cy = h * params.centerY;
    const actualRadius = Math.min(w, h) * 0.5 * params.auraRadius;
    const effectRadius = actualRadius;
    const primaryColor = params.primaryColor;
    const beamColor = params.beamColor;
    const moteColor = params.moteColor;
    const beamCount = params.beamCount;
    const moteCount = params.moteCount;
    const pc = Math.round(params.pulseCycles);
    const moteSize = params.moteSize;

    const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
    const proj3 = (lx, ly, lz) => {
      const r = transform([lx, ly, lz]);
      const d = 3.5;
      const dz = d - r[2];
      const s = dz > 0.15 ? d / dz : d / 0.15;
      return { x: cx + r[0] * effectRadius * s, y: cy - r[1] * effectRadius * s, z: r[2] };
    };

    const center = proj3(0, 0, 0);
    const pulseScale = 0.90 + 0.10 * Math.sin(t * Math.PI * 2 * pc);
    const drawStar4 = (x, y, r, col, alpha) => {
      if (r < 0.8 || alpha <= 0.01) return;
      const g = ctx.createRadialGradient(x, y, 0, x, y, r * 1.4);
      g.addColorStop(0, hexWithAlpha('#ffffff', alpha));
      g.addColorStop(0.35, hexWithAlpha(col, alpha * 0.7));
      g.addColorStop(1, hexWithAlpha(col, 0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(x, y, r * 1.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = hexWithAlpha('#ffffff', alpha * 0.95);
      ctx.beginPath();
      const inner = r * 0.22;
      for (let k = 0; k < 8; k++) {
        const a = (k / 8) * Math.PI * 2;
        const rr = k % 2 === 0 ? r : inner;
        const px = x + Math.cos(a) * rr, py = y + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    };

    // 1. AMBIENT GOLDEN RADIANCE
    {
      const rg = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, actualRadius * 1.45);
      rg.addColorStop(0,    hexWithAlpha(beamColor, 0.36 * pulseScale));
      rg.addColorStop(0.45, hexWithAlpha(primaryColor, 0.22 * pulseScale));
      rg.addColorStop(0.82, hexWithAlpha(primaryColor, 0.07));
      rg.addColorStop(1,    hexWithAlpha(primaryColor, 0));
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(center.x, center.y, actualRadius * 1.45, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. RADIANT TAPERED LIGHT BEAMS (primary + counter-rotating secondary fans)
    const drawBeamFan = (count, lenMul, widthRad, speedMul, alphaMul, offsetHalf) => {
      for (let i = 0; i < count; i++) {
        const idx = i + (offsetHalf ? 0.5 : 0);
        const beamAngle = (idx / count) * Math.PI * 2 + t * Math.PI * 2 * pc * speedMul;
        const wave = 0.55 + 0.45 * Math.sin(t * Math.PI * 2 * pc * 2 + idx * 1.7);
        const alpha = wave * alphaMul;
        const tipR = lenMul * (0.92 + 0.14 * wave);
        const b1 = proj3(Math.cos(beamAngle - widthRad * 1.6) * 0.08, 0, Math.sin(beamAngle - widthRad * 1.6) * 0.08);
        const b2 = proj3(Math.cos(beamAngle + widthRad * 1.6) * 0.08, 0, Math.sin(beamAngle + widthRad * 1.6) * 0.08);
        const m1 = proj3(Math.cos(beamAngle - widthRad) * tipR * 0.55, 0, Math.sin(beamAngle - widthRad) * tipR * 0.55);
        const m2 = proj3(Math.cos(beamAngle + widthRad) * tipR * 0.55, 0, Math.sin(beamAngle + widthRad) * tipR * 0.55);
        const tip = proj3(Math.cos(beamAngle) * tipR, 0, Math.sin(beamAngle) * tipR);
        const bg = ctx.createLinearGradient(center.x, center.y, tip.x, tip.y);
        bg.addColorStop(0,    hexWithAlpha('#ffffff', alpha * 0.9));
        bg.addColorStop(0.28, hexWithAlpha(beamColor, alpha * 0.65));
        bg.addColorStop(0.72, hexWithAlpha(primaryColor, alpha * 0.25));
        bg.addColorStop(1,    hexWithAlpha(primaryColor, 0));
        ctx.fillStyle = bg;
        ctx.beginPath();
        ctx.moveTo(b1.x, b1.y);
        ctx.lineTo(m1.x, m1.y);
        ctx.lineTo(tip.x, tip.y);
        ctx.lineTo(m2.x, m2.y);
        ctx.lineTo(b2.x, b2.y);
        ctx.closePath();
        ctx.fill();
      }
    };
    drawBeamFan(beamCount, 1.24, Math.min(0.14, 0.72 / Math.max(4, beamCount)), 1, 0.72, false);
    drawBeamFan(beamCount, 0.96, Math.min(0.10, 0.48 / Math.max(4, beamCount)), -1, 0.44, true);

    // 3. DOUBLE SACRED HALO RINGS + TICK FILIGREE
    const N = 80;
    const drawHaloRing = (rLocal, wOuter, wInner, alpha) => {
      ctx.beginPath();
      for (let i = 0; i <= N; i++) {
        const a = (i / N) * Math.PI * 2;
        const p = proj3(Math.cos(a) * rLocal, 0, Math.sin(a) * rLocal);
        if (i === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.strokeStyle = hexWithAlpha(primaryColor, alpha * 0.28);
      ctx.lineWidth = wOuter;
      ctx.stroke();
      ctx.strokeStyle = hexWithAlpha(beamColor, alpha * 0.85);
      ctx.lineWidth = wInner;
      ctx.stroke();
    };
    drawHaloRing(1.0, Math.max(6, actualRadius * 0.14), Math.max(1.8, actualRadius * 0.032), 0.92);
    drawHaloRing(0.78, Math.max(3, actualRadius * 0.07), Math.max(1.0, actualRadius * 0.016), 0.58);
    // Rotating filigree ticks between outer & inner halo
    const tickCount = 24;
    ctx.strokeStyle = hexWithAlpha(beamColor, 0.55);
    ctx.lineWidth = Math.max(1, actualRadius * 0.015);
    for (let i = 0; i < tickCount; i++) {
      const a = (i / tickCount) * Math.PI * 2 - t * Math.PI * 2 * pc;
      const p0 = proj3(Math.cos(a) * 0.80, 0, Math.sin(a) * 0.80);
      const p1 = proj3(Math.cos(a) * (i % 3 === 0 ? 0.98 : 0.90), 0, Math.sin(a) * (i % 3 === 0 ? 0.98 : 0.90));
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();
    }

    // 4. SOLAR CORE — soft multi-stop bloom + crisp star center
    const coreR = actualRadius * 0.44 * pulseScale;
    const cg = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, coreR);
    cg.addColorStop(0,    hexWithAlpha('#ffffff', 0.98));
    cg.addColorStop(0.24, hexWithAlpha(beamColor, 0.88));
    cg.addColorStop(0.58, hexWithAlpha(primaryColor, 0.42));
    cg.addColorStop(1,    hexWithAlpha(primaryColor, 0));
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.arc(center.x, center.y, coreR, 0, Math.PI * 2);
    ctx.fill();
    drawStar4(center.x, center.y, actualRadius * 0.28 * pulseScale, beamColor, 0.92);

    // 5. ORBITING STAR MOTES WITH SMOOTH TAPERED TRAILS
    for (let i = 0; i < moteCount; i++) {
      const orbitAngle = (i / moteCount) * Math.PI * 2 + t * Math.PI * 2 * pc;
      const moteRadius_local = 0.56 + 0.18 * Math.sin(t * Math.PI * 2 * pc + i * 1.4);
      const p = proj3(Math.cos(orbitAngle) * moteRadius_local, 0, Math.sin(orbitAngle) * moteRadius_local);
      const sizeSin = 0.65 + 0.35 * Math.sin(t * Math.PI * 2 * pc * 2 + i * 1.3);
      const size = Math.max(1.8, moteSize * sizeSin * 1.15);
      const alpha = 0.68 + 0.32 * Math.sin(t * Math.PI * 2 * pc * 2 + i * 2.1) ** 2;

      const tail = proj3(Math.cos(orbitAngle - 0.32) * moteRadius_local, 0, Math.sin(orbitAngle - 0.32) * moteRadius_local);
      const mid  = proj3(Math.cos(orbitAngle - 0.16) * moteRadius_local, 0, Math.sin(orbitAngle - 0.16) * moteRadius_local);
      const tg = ctx.createLinearGradient(tail.x, tail.y, p.x, p.y);
      tg.addColorStop(0, hexWithAlpha(moteColor, 0));
      tg.addColorStop(1, hexWithAlpha(moteColor, alpha * 0.72));
      ctx.strokeStyle = tg;
      ctx.lineWidth = Math.max(1, size * 0.65);
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(tail.x, tail.y);
      ctx.quadraticCurveTo(mid.x, mid.y, p.x, p.y);
      ctx.stroke();

      drawStar4(p.x, p.y, size * 1.55, moteColor, alpha);
    }

    // 5. OUTER SPARKLE RING — at local radius ~0.98 in XZ plane
    for (let i = 0; i < moteCount; i++) {
      const sparkleAngle = (i / moteCount) * Math.PI * 2 + t * Math.PI * 2 * 1;
      const sp = proj3(Math.cos(sparkleAngle) * 0.98, 0, Math.sin(sparkleAngle) * 0.98);
      const sparkleSin = Math.sin(t * Math.PI * 2 * pc + i * 0.8);
      const sparkleAlpha = 0.3 + 0.5 * sparkleSin;
      const sparkleSize = 1.5 + 1.5 * Math.abs(sparkleSin);
      ctx.save();
      ctx.globalAlpha = Math.max(0, sparkleAlpha);
      ctx.fillStyle = primaryColor;
      ctx.beginPath();
      ctx.arc(sp.x, sp.y, sparkleSize, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  RR_ANIMATION_REGISTRY.push({
    id:           'holy-aura',
    name: 'Holy Aura',
    categoryId: 'energy',
    defaultBlend: 'lighter',
    render: renderHolyAuraFrame,
    params: [
      { key: 'primaryColor', label: 'Primary Color', type: 'color',  default: '#ffffaa' },
      { key: 'beamColor',    label: 'Beam Color',    type: 'color',  default: '#ffffff' },
      { key: 'moteColor',    label: 'Mote Color',    type: 'color',  default: '#ffee66' },
      { key: 'centerX',     label: 'Center X',      type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'centerY',     label: 'Center Y',      type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'auraRadius',  label: 'Aura Radius',   type: 'slider', min: 0.1, max: 0.7, step: 0.02, default: 0.38 },
      { key: 'beamCount',   label: 'Beam Count',    type: 'slider', min: 4,   max: 20,  step: 1,    default: 8    },
      { key: 'moteCount',   label: 'Mote Count',    type: 'slider', min: 3,   max: 20,  step: 1,    default: 8    },
      { key: 'pulseCycles', label: 'Pulse Cycles',  type: 'slider', min: 1,   max: 6,   step: 1,    default: 3    },
      { key: 'moteSize',    label: 'Mote Size',     type: 'slider', min: 2,   max: 12,  step: 1,    default: 5    },
      ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -90 } : p),
    ],
    noRandomize: ['centerX', 'centerY'],
  });
})();
