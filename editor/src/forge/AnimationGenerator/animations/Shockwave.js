(function () {
  function renderShockwaveFrame(ctx, w, h, frameIdx, totalFrames, params) {
    const t = frameIdx / totalFrames;
    ctx.clearRect(0, 0, w, h);

    const cx = w * params.centerX;
    const cy = h * params.centerY;
    const maxRadius = Math.min(w, h) * 0.5 * params.maxRadius;
    const effectRadius = maxRadius;
    const ringCount = params.ringCount;
    const thickness = params.thickness;
    const debrisCount = params.debrisCount;
    const waveColor = params.waveColor;
    const debrisColor = params.debrisColor;

    const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
    const proj3 = (lx, ly, lz) => {
      const r = transform([lx, ly, lz]);
      const d = 3.5;
      const dz = d - r[2];
      const s = dz > 0.15 ? d / dz : d / 0.15;
      return { x: cx + r[0] * effectRadius * s, y: cy - r[1] * effectRadius * s, z: r[2] };
    };

    const pc = proj3(0, 0, 0);
    const hotWave = mixHexColors(waveColor, '#ffffff', 0.65);

    // ── 1. GLOWING GROUND FISSURE CRACKS ─────────────────────────────────────
    if (debrisCount > 0) {
      for (let i = 0; i < debrisCount; i++) {
        const rnd = Math.abs(Math.sin(i * 127.1 + 311.7)) % 1;
        const baseAngle = (i / debrisCount) * Math.PI * 2 + (rnd - 0.5) * 0.35;
        const crackGrowth = Math.min(1, t * 4.5);
        const crackLength = maxRadius * (0.55 + rnd * 0.45) * crackGrowth;
        const crackAlpha = 0.82 * (1 - t * 0.55);

        const seg1Local = (crackLength * 0.35) / effectRadius;
        const seg2Local = (crackLength * 0.35) / effectRadius;
        const seg3Local = (crackLength * 0.30) / effectRadius;
        const a1 = baseAngle + Math.sin(i * 3.7) * 0.16;
        const a2 = baseAngle + Math.sin(i * 7.1) * 0.28;
        const a3 = baseAngle + Math.sin(i * 13.3) * 0.22;

        const p0 = pc;
        const p1 = proj3(Math.cos(a1) * seg1Local, 0, Math.sin(a1) * seg1Local);
        const lx2 = Math.cos(a1) * seg1Local + Math.cos(a2) * seg2Local;
        const lz2 = Math.sin(a1) * seg1Local + Math.sin(a2) * seg2Local;
        const p2 = proj3(lx2, 0, lz2);
        const p3 = proj3(lx2 + Math.cos(a3) * seg3Local, 0, lz2 + Math.sin(a3) * seg3Local);

        const cg = ctx.createLinearGradient(p0.x, p0.y, p3.x, p3.y);
        cg.addColorStop(0, hexWithAlpha('#ffffff', crackAlpha));
        cg.addColorStop(0.45, hexWithAlpha(waveColor, crackAlpha * 0.85));
        cg.addColorStop(1, hexWithAlpha(debrisColor, 0));

        ctx.save();
        ctx.lineCap = 'round';
        ctx.lineJoin = 'round';
        ctx.beginPath();
        ctx.moveTo(p0.x, p0.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p3.x, p3.y);
        ctx.strokeStyle = hexWithAlpha(waveColor, crackAlpha * 0.28);
        ctx.lineWidth = 4.5 + rnd * 2.0;
        ctx.stroke();
        ctx.strokeStyle = cg;
        ctx.lineWidth = 1.4 + rnd * 0.9;
        ctx.stroke();
        ctx.restore();
      }
    }

    // ── 2. LUMINOUS SHOCKWAVE RINGS (bloom + colored body + razor-hot leading edge) ──
    const N = 80;
    for (let i = 0; i < ringCount; i++) {
      const phaseOffset = i / ringCount;
      const life = (t + phaseOffset) % 1;
      const rLocal = 0.08 + (1 - Math.pow(1 - life, 2.2)) * 0.96;
      const alpha = Math.pow(1 - life, 0.9) * 0.95;
      const lw = Math.max(1.2, thickness * (1 - life * 0.72) + 1);
      const ringColor = mixHexColors(hotWave, debrisColor, life * 0.65);

      ctx.save();
      ctx.beginPath();
      for (let j = 0; j <= N; j++) {
        const a = (j / N) * Math.PI * 2;
        const p = proj3(Math.cos(a) * rLocal, 0, Math.sin(a) * rLocal);
        if (j === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.strokeStyle = hexWithAlpha(waveColor, alpha * 0.26);
      ctx.lineWidth = lw * 3.4;
      ctx.stroke();
      ctx.strokeStyle = hexWithAlpha(ringColor, alpha * 0.82);
      ctx.lineWidth = lw * 1.2;
      ctx.stroke();
      ctx.strokeStyle = hexWithAlpha('#ffffff', alpha * 0.92);
      ctx.lineWidth = Math.max(0.8, lw * 0.36);
      ctx.stroke();
      ctx.restore();
    }

    // ── 3. TAPERED DEBRIS STREAKS & SPARKS ───────────────────────────────────
    const totalDebris = debrisCount * 2;
    for (let i = 0; i < totalDebris; i++) {
      const angle = (i / Math.max(1, totalDebris)) * Math.PI * 2 + Math.sin(i * 5.7) * 0.4;
      const life = (t + i * 0.07) % 1;
      const speed = 0.65 + Math.sin(i * 11.3) * 0.32;
      const rNow = life * speed;
      const rPrev = Math.max(0, (life - 0.12) * speed);
      const yNow = Math.sin(life * Math.PI) * 0.28;
      const yPrev = Math.sin(Math.max(0, life - 0.12) * Math.PI) * 0.28;
      const p0 = proj3(Math.cos(angle) * rPrev, yPrev, Math.sin(angle) * rPrev);
      const p1 = proj3(Math.cos(angle) * rNow,  yNow,  Math.sin(angle) * rNow);
      const size = Math.max(1.0, (1 - life) * 3.4 + 0.8);
      const alpha = Math.sin(life * Math.PI) * 0.9;
      const col = mixHexColors(hotWave, debrisColor, Math.min(1, life * 1.3));

      const sg = ctx.createLinearGradient(p0.x, p0.y, p1.x, p1.y);
      sg.addColorStop(0, hexWithAlpha(debrisColor, 0));
      sg.addColorStop(1, hexWithAlpha(col, alpha));
      ctx.strokeStyle = sg;
      ctx.lineWidth = size * 0.85;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(p0.x, p0.y);
      ctx.lineTo(p1.x, p1.y);
      ctx.stroke();

      ctx.fillStyle = hexWithAlpha('#ffffff', alpha * 0.9);
      ctx.beginPath();
      ctx.arc(p1.x, p1.y, size * 0.6, 0, Math.PI * 2);
      ctx.fill();
    }

    // ── 4. CENTRAL IMPACT STARBURST FLASH ────────────────────────────────────
    const flashAlpha = (1 - Math.min(1, t * 3.2)) * 0.95;
    if (flashAlpha > 0.01) {
      const fr = maxRadius * (0.28 + t * 0.65);
      const fg = ctx.createRadialGradient(pc.x, pc.y, 0, pc.x, pc.y, fr);
      fg.addColorStop(0,    hexWithAlpha('#ffffff', flashAlpha));
      fg.addColorStop(0.32, hexWithAlpha(hotWave,   flashAlpha * 0.8));
      fg.addColorStop(0.7,  hexWithAlpha(waveColor, flashAlpha * 0.28));
      fg.addColorStop(1,    hexWithAlpha(waveColor, 0));
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(pc.x, pc.y, fr, 0, Math.PI * 2);
      ctx.fill();
      // 8-point shock star
      ctx.fillStyle = hexWithAlpha('#ffffff', flashAlpha * 0.88);
      ctx.beginPath();
      for (let k = 0; k < 16; k++) {
        const a = (k / 16) * Math.PI * 2;
        const rr = k % 2 === 0 ? fr * 0.92 : fr * 0.14;
        const px = pc.x + Math.cos(a) * rr, py = pc.y + Math.sin(a) * rr;
        if (k === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
    }

    // ── 5. SECONDARY RIPPLE ──────────────────────────────────────────────────
    const life2 = Math.max(0, t - 0.3) / 0.7;
    if (life2 > 0) {
      const r2Local = life2 * 1.3;
      const alpha2 = (1 - life2) * 0.4;
      ctx.save();
      ctx.globalAlpha = alpha2;
      ctx.strokeStyle = waveColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      for (let j = 0; j <= N; j++) {
        const a = (j / N) * Math.PI * 2;
        const p = proj3(Math.cos(a) * r2Local, 0, Math.sin(a) * r2Local);
        if (j === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.stroke();
      ctx.restore();
    }
  }

  RR_ANIMATION_REGISTRY.push({
    id:           'shockwave',
    name: 'Shockwave',
    categoryId: 'physical',
    defaultBlend: 'source-over',
    description: 'Concentric shockwave rings with ground-crack radial lines, debris particles, and a central impact flash.',
    render: renderShockwaveFrame,
    noRandomize: ['centerX', 'centerY'],
    params: [
      { key: 'waveColor',   label: 'Wave Color',    type: 'color',  default: '#aaddff' },
      { key: 'debrisColor', label: 'Debris Color',  type: 'color',  default: '#886644' },
      { key: 'centerX',     label: 'Center X',      type: 'slider', min: 0,   max: 1,    step: 0.02, default: 0.5  },
      { key: 'centerY',     label: 'Center Y',      type: 'slider', min: 0,   max: 1,    step: 0.02, default: 0.55 },
      { key: 'maxRadius',   label: 'Max Radius',    type: 'slider', min: 0.1, max: 1.0,  step: 0.02, default: 0.45 },
      { key: 'ringCount',   label: 'Ring Count',    type: 'slider', min: 1,   max: 5,    step: 1,    default: 2    },
      { key: 'thickness',   label: 'Ring Thickness',type: 'slider', min: 1,   max: 20,   step: 1,    default: 8    },
      { key: 'debrisCount', label: 'Debris Count',  type: 'slider', min: 0,   max: 24,   step: 1,    default: 12   },
      ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -70 } : p),
    ],
  });
}());
