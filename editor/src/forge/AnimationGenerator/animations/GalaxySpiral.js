(function () {
  function renderGalaxySpiralFrame(ctx, w, h, frameIdx, totalFrames, params) {
    const t = frameIdx / totalFrames;
    ctx.clearRect(0, 0, w, h);

    const cx = w * params.centerX;
    const cy = h * params.centerY;
    const effectRadius = Math.min(w, h) * 0.5 * params.maxRadius;
    const armCount = Math.round(params.armCount);
    const starsPerArm = Math.round(params.starsPerArm);
    const starCount = Math.round(params.starCount);
    const rotationCycles = Math.round(params.rotationCycles);
    const rotationAngle = t * Math.PI * 2 * rotationCycles;

    const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
    const proj3 = (lx, ly, lz) => {
      const r = transform([lx, ly, lz]);
      const d = 3.5;
      const dz = d - r[2];
      const s = dz > 0.15 ? d / dz : d / 0.15;
      return { x: cx + r[0] * effectRadius * s, y: cy - r[1] * effectRadius * s, z: r[2] };
    };

    const pr = s => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };
    const armCol = params.armColor;
    const coreCol = params.coreColor;
    const hotArm = mixHexColors(armCol, '#ffffff', 0.45);
    const knotCol = mixHexColors(armCol, '#ff66cc', 0.42);
    const core = proj3(0, 0, 0);

    function spiralPos(k, s, angJitter = 0, radJitter = 0, yOff = 0) {
      const armAngleOffset = k * (Math.PI * 2 / armCount);
      const spiralAngle = armAngleOffset + Math.pow(s, 0.85) * Math.PI * 2.6 + rotationAngle + angJitter;
      const r = Math.max(0.02, s + radJitter);
      const p = proj3(Math.cos(spiralAngle) * r, yOff, Math.sin(spiralAngle) * r);
      return { x: p.x, y: p.y, z: p.z, s };
    }

    // 1. SOFT GALACTIC HALO DISK
    {
      const g = ctx.createRadialGradient(core.x, core.y, 0, core.x, core.y, effectRadius * 1.15);
      g.addColorStop(0,    hexWithAlpha(coreCol, 0.34 * params.coreGlow));
      g.addColorStop(0.35, hexWithAlpha(armCol,  0.22));
      g.addColorStop(0.75, hexWithAlpha(armCol,  0.07));
      g.addColorStop(1,    hexWithAlpha(armCol,  0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(core.x, core.y, effectRadius * 1.15, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. VOLUMETRIC NEBULAR SPIRAL ARMS (soft glowing gas puffs + star-forming H-II knots)
    const cloudSteps = 22;
    for (let k = 0; k < armCount; k++) {
      for (let c = 0; c < cloudSteps; c++) {
        const s = 0.08 + (c / (cloudSteps - 1)) * 0.90;
        const jA = (pr(k * 97 + c * 17) - 0.5) * 0.22;
        const jR = (pr(k * 53 + c * 29) - 0.5) * 0.08;
        const pos = spiralPos(k, s, jA, jR, 0);
        const cloudR = effectRadius * (0.26 - s * 0.10) * (0.8 + 0.4 * pr(k * 13 + c * 7));
        const col = (c % 5 === 2) ? knotCol : mixHexColors(coreCol, armCol, Math.min(1, s * 1.35));
        const alpha = (1 - s * 0.58) * (c % 5 === 2 ? 0.24 : 0.20);
        const g = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, cloudR);
        g.addColorStop(0,   hexWithAlpha(col, alpha));
        g.addColorStop(0.5, hexWithAlpha(armCol, alpha * 0.45));
        g.addColorStop(1,   hexWithAlpha(armCol, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(pos.x, pos.y, cloudR, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    // 3. SPARKLING PINPOINT ARM STARS (dispersed organically across each spiral arm)
    for (let k = 0; k < armCount; k++) {
      for (let j = 0; j < starsPerArm; j++) {
        const u = (j + 0.5) / Math.max(1, starsPerArm);
        const s = 0.06 + Math.pow(u, 0.85) * 0.94;
        const spread = 0.14 + s * 0.28;
        const r1 = pr(k * 131 + j * 19 + 3);
        const r2 = pr(k * 73  + j * 37 + 11);
        const r3 = pr(k * 41  + j * 59 + 23);
        // Gaussian-ish clustering around arm spine
        const angJ = ((r1 + r2) - 1) * spread;
        const radJ = (r3 - 0.5) * 0.12;
        const yOff = (r2 - 0.5) * 0.06 * (1 - s * 0.6);
        const pos = spiralPos(k, s, angJ, radJ, yOff);
        const twinkle = 0.65 + 0.35 * Math.sin(t * Math.PI * 2 * rotationCycles + k * 2.1 + j * 1.7);
        const isHero = r3 > 0.88;
        const sz = isHero ? (1.4 + r1 * 1.6) : (0.65 + r1 * 1.15);
        const col = isHero ? '#ffffff' : (r2 > 0.55 ? hotArm : mixHexColors(coreCol, '#ffffff', 0.55));
        const alpha = (1 - s * 0.45) * twinkle * (isHero ? 0.95 : 0.72);

        if (isHero) {
          const hg = ctx.createRadialGradient(pos.x, pos.y, 0, pos.x, pos.y, sz * 2.8);
          hg.addColorStop(0, hexWithAlpha('#ffffff', alpha));
          hg.addColorStop(0.4, hexWithAlpha(hotArm, alpha * 0.55));
          hg.addColorStop(1, hexWithAlpha(armCol, 0));
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, sz * 2.8, 0, Math.PI * 2);
          ctx.fill();
          // Tiny cross glint
          ctx.strokeStyle = hexWithAlpha('#ffffff', alpha * 0.75);
          ctx.lineWidth = 0.75;
          const cl = sz * 2.6;
          ctx.beginPath();
          ctx.moveTo(pos.x - cl, pos.y); ctx.lineTo(pos.x + cl, pos.y);
          ctx.moveTo(pos.x, pos.y - cl); ctx.lineTo(pos.x, pos.y + cl);
          ctx.stroke();
        } else {
          ctx.fillStyle = hexWithAlpha(col, alpha);
          ctx.beginPath();
          ctx.arc(pos.x, pos.y, sz, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // 4. LUMINOUS GALACTIC BULGE CORE
    {
      const bulgeR = effectRadius * (0.42 * (0.5 + 0.5 * params.coreGlow));
      const bg = ctx.createRadialGradient(core.x, core.y, 0, core.x, core.y, bulgeR);
      bg.addColorStop(0,    hexWithAlpha('#ffffff', Math.min(1, 0.95 * params.coreGlow + 0.15)));
      bg.addColorStop(0.22, hexWithAlpha(mixHexColors(coreCol, '#ffffff', 0.45), 0.85 * params.coreGlow));
      bg.addColorStop(0.55, hexWithAlpha(coreCol, 0.36 * params.coreGlow));
      bg.addColorStop(1,    hexWithAlpha(armCol, 0));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(core.x, core.y, bulgeR, 0, Math.PI * 2);
      ctx.fill();
    }

    // 5. SCATTERED DEEP-SPACE BACKGROUND STARS
    for (let i = 0; i < starCount; i++) {
      const lx = (pr(i * 17 + 1) - 0.5) * 2.6;
      const lz = (pr(i * 31 + 5) - 0.5) * 2.6;
      const p = proj3(lx, 0, lz);
      if (p.x < 0 || p.x > w || p.y < 0 || p.y > h) continue;
      const twinkleAlpha = 0.22 + 0.55 * Math.pow(0.5 + 0.5 * Math.sin(t * Math.PI * 2 * rotationCycles + i * 2.17), 2);
      const size = 0.6 + pr(i * 43 + 9) * 1.1;
      ctx.fillStyle = hexWithAlpha((i % 4 === 0) ? hotArm : '#ffffff', twinkleAlpha);
      ctx.beginPath();
      ctx.arc(p.x, p.y, size, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  RR_ANIMATION_REGISTRY.push({
    id:           'galaxy-spiral',
    name: 'Galaxy Spiral',
    categoryId: 'geometric',
    defaultBlend: 'screen',
    description: 'Rotating galaxy with logarithmic spiral arms, star field, and glowing nebula core.',
    noRandomize: ['centerX', 'centerY'],
    params: [
      { key: 'armColor', label: 'Arm Color', type: 'color',  default: '#8844ff' },
      { key: 'coreColor', label: 'Core Color', type: 'color',  default: '#ffcc44' },
      { key: 'centerX', label: 'Center X', type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'centerY', label: 'Center Y', type: 'slider', min: 0,   max: 1,   step: 0.02, default: 0.5  },
      { key: 'armCount', label: 'Arm Count', type: 'slider', min: 1,   max: 6,   step: 1,    default: 2    },
      { key: 'maxRadius', label: 'Max Radius', type: 'slider', min: 0.1, max: 0.9, step: 0.02, default: 0.45 },
      { key: 'starsPerArm', label: 'Stars Per Arm', type: 'slider', min: 20,  max: 200, step: 10,   default: 80   },
      { key: 'rotationCycles', label: 'Rotation Cycles', type: 'slider', min: 1,   max: 4,   step: 1,    default: 1    },
      { key: 'starCount', label: 'Star Count', type: 'slider', min: 0,   max: 200, step: 10,   default: 60   },
      { key: 'coreGlow', label: 'Core Glow', type: 'slider', min: 0,   max: 1,   step: 0.05, default: 0.7  },
      ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -60 } : p)
    ],
    render: renderGalaxySpiralFrame
  });
})();
