(function () {

  function renderExplosionFrame(ctx, w, h, frameIdx, totalFrames, params) {
    const t = frameIdx / Math.max(1, totalFrames);
    ctx.clearRect(0, 0, w, h);

    const clamp = (v, mn, mx) => (v < mn ? mn : v > mx ? mx : v);
    const easeOut = x => { const c = 1 - clamp(x, 0, 1); return 1 - c * c * c; };
    const easeOutQuart = x => { const c = 1 - clamp(x, 0, 1); const c2 = c * c; return 1 - c2 * c2; };
    const pr = s => { const x = Math.sin(s * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

    const cx = w * params.centerX;
    const cy = h * params.centerY;
    const R  = Math.min(w, h) * 0.5 * params.maxRadius;

    const { transform } = makeSymbol3DTransform(params, t, 0, 0, 1);
    const proj3 = (lx, ly, lz) => {
      const r = transform([lx, ly, lz]);
      const d = 3.5;
      const dz = d - r[2];
      const s = dz > 0.15 ? d / dz : d / 0.15;
      return { x: cx + r[0] * R * s, y: cy - r[1] * R * s, z: r[2], s };
    };

    const coreCol    = params.coreColor;
    const outerCol   = params.outerColor;
    const midCol     = mixHexColors(coreCol, outerCol, 0.46);
    const deepCol    = mixHexColors(outerCol, '#3a0602', 0.55);
    const hotCol     = mixHexColors(coreCol, '#ffffff', 0.72);
    const ashDark    = mixHexColors(outerCol, '#261f24', 0.86);
    const ashMid     = mixHexColors(outerCol, '#4c3e44', 0.82);
    const ashLight   = mixHexColors(midCol,   '#68585e', 0.76);
    const center     = proj3(0, 0, 0);

    // ── 1. Warm atmospheric blast glow (fills blast perimeter softly) ──
    const bloomEnv = t < 0.72 ? Math.sin(clamp(t / 0.72, 0, 1) * Math.PI) : 0;
    if (bloomEnv > 0.01) {
      const br = R * (0.95 + easeOut(t * 1.6) * 0.95);
      const bg = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, br);
      bg.addColorStop(0,    hexWithAlpha(coreCol,  0.40 * bloomEnv));
      bg.addColorStop(0.42, hexWithAlpha(outerCol, 0.24 * bloomEnv));
      bg.addColorStop(1,    hexWithAlpha(outerCol, 0));
      ctx.fillStyle = bg;
      ctx.beginPath();
      ctx.arc(center.x, center.y, br, 0, Math.PI * 2);
      ctx.fill();
    }

    // ── 2. Back billowing smoke plume (warm under-lit cauliflower clouds) ──
    const smokeCount = Math.round(params.smokeCount);
    const drawSmokePuff = (px, py, rad, st, alphaMul, hotBias) => {
      const a = Math.sin(clamp(st, 0, 1) * Math.PI) * alphaMul;
      if (a <= 0.015 || rad <= 1) return;
      // Offset inner gradient toward blast center so the fireball under-lights the smoke!
      const ox = px + (center.x - px) * 0.28;
      const oy = py + (center.y - py) * 0.28;
      const g = ctx.createRadialGradient(ox, oy, rad * 0.06, px, py, rad);
      const heat = clamp((1 - st * 1.45) * hotBias, 0, 1);
      const litEdge = heat > 0.05 ? mixHexColors(ashLight, outerCol, heat * 0.82) : ashLight;
      const midShade = heat > 0.08 ? mixHexColors(ashMid, deepCol, heat * 0.55) : ashMid;
      g.addColorStop(0,    hexWithAlpha(litEdge,  a * 0.92));
      g.addColorStop(0.45, hexWithAlpha(midShade, a * 0.84));
      g.addColorStop(0.78, hexWithAlpha(ashDark,  a * 0.52));
      g.addColorStop(1,    hexWithAlpha(ashDark,  0));
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    };

    if (smokeCount > 0 && t > 0.14) {
      const totalPuffs = smokeCount + 8;
      for (let i = 0; i < totalPuffs; i++) {
        const delay = 0.14 + pr(i + 7) * 0.20;
        const st = clamp((t - delay) / (1 - delay), 0, 1);
        if (st <= 0) continue;
        const isCore = i < 4;
        const clusterAng = ((i % 3) * 2.15 + 0.4) + (pr(i + 31) - 0.5) * 1.45;
        const spread = isCore
          ? (0.04 + easeOut(st) * (0.18 + pr(i + 53) * 0.16))
          : (0.18 + easeOut(st) * (0.48 + pr(i + 53) * 0.36));
        const lift = (pr(i + 89) - 0.35) * 0.36 + st * 0.22;
        const p = proj3(Math.cos(clusterAng) * spread, lift, Math.sin(clusterAng) * spread);
        const rad = R * (isCore ? (0.34 + easeOut(st) * 0.30) : (0.24 + easeOut(st) * (0.32 + pr(i + 19) * 0.22)));
        drawSmokePuff(p.x, p.y, rad, st, isCore ? 0.68 : 0.66, 1.0);
      }
    }

    // ── 3. Fast Concussive Pressure Wave (smooth translucent heat-wave, clears early) ──
    const shockwaveRings = Math.round(params.shockwaveRings);
    const ringPoints = 56;
    for (let i = 0; i < shockwaveRings; i++) {
      const ringT = clamp((t - i * 0.045) / 0.34, 0, 1);
      if (ringT <= 0 || ringT >= 1) continue;
      const ringR = 0.30 + easeOutQuart(ringT) * (1.26 + i * 0.18);
      const ringAlpha = Math.pow(1 - ringT, 2.0) * (i === 0 ? 0.58 : 0.34);
      if (ringAlpha <= 0.02) continue;
      const ringCol = mixHexColors(hotCol, outerCol, clamp(ringT * 1.25, 0, 1));
      const baseW = Math.max(1.2, R * 0.08 * (1 - ringT * 0.78));

      ctx.beginPath();
      for (let j = 0; j <= ringPoints; j++) {
        const a = (j / ringPoints) * Math.PI * 2;
        const p = proj3(Math.cos(a) * ringR, 0, Math.sin(a) * ringR);
        if (j === 0) ctx.moveTo(p.x, p.y); else ctx.lineTo(p.x, p.y);
      }
      ctx.closePath();
      ctx.strokeStyle = hexWithAlpha(ringCol, ringAlpha * 0.32);
      ctx.lineWidth = baseW * 2.8;
      ctx.stroke();
      ctx.strokeStyle = hexWithAlpha(hotCol, ringAlpha * 0.52);
      ctx.lineWidth = baseW * 0.9;
      ctx.stroke();
    }

    // ── 4. Roaring Asymmetric Billowing Fireball & Flame Tongues (t: 0.0 -> 0.78) ──
    if (t < 0.78) {
      const fbT = clamp(t / 0.78, 0, 1);
      const expand = easeOutQuart(clamp(fbT * 2.4, 0, 1));
      const fade = fbT < 0.28 ? 1 : Math.pow(1 - (fbT - 0.28) / 0.72, 1.35);

      // 4a. Erupting jagged flame plumes shooting outward from the core (early-mid phase)
      if (fbT < 0.56) {
        const plumeEnv = Math.sin(clamp(fbT / 0.56, 0, 1) * Math.PI);
        const plumeCount = 10;
        for (let i = 0; i < plumeCount; i++) {
          const baseA = (i / plumeCount) * Math.PI * 2 + (pr(i + 17) - 0.5) * 0.45;
          const reach = (0.58 + pr(i + 43) * 0.55) * (0.35 + 0.75 * expand);
          const tip = proj3(Math.cos(baseA) * reach, (pr(i + 73) - 0.45) * 0.45 * expand, Math.sin(baseA) * reach);
          const dx = tip.x - center.x, dy = tip.y - center.y;
          const len = Math.hypot(dx, dy) || 1;
          const nx = -dy / len, ny = dx / len;
          const baseW = R * (0.14 + pr(i + 61) * 0.14) * plumeEnv;
          const g = ctx.createLinearGradient(center.x, center.y, tip.x, tip.y);
          g.addColorStop(0,    hexWithAlpha(coreCol,  0.85 * plumeEnv));
          g.addColorStop(0.55, hexWithAlpha(midCol,   0.72 * plumeEnv));
          g.addColorStop(0.85, hexWithAlpha(outerCol, 0.42 * plumeEnv));
          g.addColorStop(1,    hexWithAlpha(deepCol,  0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.moveTo(center.x + nx * baseW, center.y + ny * baseW);
          ctx.quadraticCurveTo(
            center.x + dx * 0.55 + nx * baseW * 0.55,
            center.y + dy * 0.55 + ny * baseW * 0.55,
            tip.x, tip.y
          );
          ctx.quadraticCurveTo(
            center.x + dx * 0.55 - nx * baseW * 0.55,
            center.y + dy * 0.55 - ny * baseW * 0.55,
            center.x - nx * baseW, center.y - ny * baseW
          );
          ctx.closePath();
          ctx.fill();
        }
      }

      // 4b. Cohesive volumetric billowing fireball (tight overlapping multi-layer puffs,
      //     drawn back-to-front in 3 temperature shells: deep crimson body -> roaring orange -> white-hot interior)
      const lobeCount = 16;
      const lobes = [];
      for (let i = 0; i < lobeCount; i++) {
        const r1 = pr(i + 13), r2 = pr(i + 41), r3 = pr(i + 67), r4 = pr(i + 97);
        const ang = (i / lobeCount) * Math.PI * 2 + (r1 - 0.5) * 0.48;
        const elev = (r2 - 0.44) * 0.52;
        const speed = i < 5 ? (0.08 + r3 * 0.16) : (0.20 + r3 * 0.34);
        const spread = speed * expand;
        const lp = proj3(Math.cos(ang) * spread, elev * expand + fbT * 0.06, Math.sin(ang) * spread);
        const lr = R * (i < 5 ? (0.44 + r4 * 0.18) : (0.30 + r4 * 0.22)) * (0.46 + 0.68 * expand) * (0.82 + 0.22 * fade);
        lobes.push({ x: lp.x, y: lp.y, z: lp.z, r: lr, coolOff: r2 * 0.18, isInner: i < 5 });
      }
      lobes.sort((a, b) => a.z - b.z);

      // Pass 1: Deep crimson-orange outer silhouette cloud (merges all lobes into one roaring mass)
      const coolGlobal = clamp(fbT * 1.15, 0, 1);
      for (const lb of lobes) {
        const g = ctx.createRadialGradient(lb.x, lb.y, lb.r * 0.12, lb.x, lb.y, lb.r);
        g.addColorStop(0,    hexWithAlpha(mixHexColors(midCol, outerCol, coolGlobal * 0.85), 0.82 * fade));
        g.addColorStop(0.58, hexWithAlpha(mixHexColors(outerCol, deepCol, coolGlobal * 0.7), 0.70 * fade));
        g.addColorStop(1,    hexWithAlpha(deepCol, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(lb.x, lb.y, lb.r, 0, Math.PI * 2);
        ctx.fill();
      }

      // Pass 2: Blazing golden-orange interior billow (tighter radius, shifted slightly inward toward core)
      for (const lb of lobes) {
        const cool = clamp(fbT * 1.25 + lb.coolOff, 0, 1);
        const ix = lb.x + (center.x - lb.x) * 0.32;
        const iy = lb.y + (center.y - lb.y) * 0.32;
        const ir = lb.r * (lb.isInner ? 0.82 : 0.68);
        const cHot = cool < 0.45
          ? mixHexColors(hotCol, coreCol, cool / 0.45)
          : mixHexColors(coreCol, midCol, (cool - 0.45) / 0.55);
        const g = ctx.createRadialGradient(ix, iy, 0, ix, iy, ir);
        g.addColorStop(0,    hexWithAlpha(cHot,    (lb.isInner ? 0.92 : 0.76) * fade));
        g.addColorStop(0.55, hexWithAlpha(midCol,  0.52 * fade));
        g.addColorStop(1,    hexWithAlpha(outerCol, 0));
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(ix, iy, ir, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4c. Crackling secondary micro-bursts around the blast perimeter
      for (let m = 0; m < 3; m++) {
        const mStart = 0.10 + m * 0.10;
        const mt = clamp((t - mStart) / 0.28, 0, 1);
        if (mt <= 0 || mt >= 1) continue;
        const ma = m * 2.25 + 0.7;
        const md = 0.42 + pr(m + 203) * 0.32;
        const mp = proj3(Math.cos(ma) * md, (pr(m + 211) - 0.4) * 0.35, Math.sin(ma) * md);
        const mr = R * (0.16 + easeOut(mt) * 0.26);
        const mAlpha = Math.sin(mt * Math.PI) * 0.9;
        const mg = ctx.createRadialGradient(mp.x, mp.y, 0, mp.x, mp.y, mr);
        mg.addColorStop(0,    hexWithAlpha('#ffffff', mAlpha));
        mg.addColorStop(0.35, hexWithAlpha(coreCol,   mAlpha * 0.85));
        mg.addColorStop(0.72, hexWithAlpha(outerCol,  mAlpha * 0.45));
        mg.addColorStop(1,    hexWithAlpha(outerCol,  0));
        ctx.fillStyle = mg;
        ctx.beginPath();
        ctx.arc(mp.x, mp.y, mr, 0, Math.PI * 2);
        ctx.fill();
      }

      // 4d. Searing white-hot central furnace heart (t: 0.0 -> 0.54)
      if (fbT < 0.70) {
        const hFade = Math.pow(1 - fbT / 0.70, 1.3);
        const heartR = R * (0.36 + 0.38 * expand) * (0.55 + 0.45 * hFade);
        if (heartR > 1) {
          const hg = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, heartR);
          hg.addColorStop(0,    hexWithAlpha('#ffffff', 0.98 * hFade));
          hg.addColorStop(0.32, hexWithAlpha(hotCol,    0.88 * hFade));
          hg.addColorStop(0.68, hexWithAlpha(coreCol,   0.46 * hFade));
          hg.addColorStop(1,    hexWithAlpha(midCol,    0));
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(center.x, center.y, heartR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // ── 5. Foreground curling dark smoke wisps (adds 3D overlap over cooling fire) ──
    if (smokeCount > 0 && t > 0.30) {
      const fgCount = Math.max(3, Math.round(smokeCount * 0.55));
      for (let i = 0; i < fgCount; i++) {
        const delay = 0.30 + pr(i + 313) * 0.18;
        const st = clamp((t - delay) / (1 - delay), 0, 1);
        if (st <= 0) continue;
        const ang = (i / fgCount) * Math.PI * 2 + 0.9 + pr(i + 331) * 0.5;
        const spread = 0.16 + easeOut(st) * (0.52 + pr(i + 347) * 0.34);
        const lift = (pr(i + 359) - 0.3) * 0.35 + st * 0.28;
        const p = proj3(Math.cos(ang) * spread, lift, Math.sin(ang) * spread);
        const rad = R * (0.18 + easeOut(st) * (0.30 + pr(i + 373) * 0.18));
        drawSmokePuff(p.x, p.y, rad, st, 0.58, 0.7);
      }
    }

    // ── 6. High-Velocity Shrapnel, Glowing Debris Chunks & Ember Streaks ──
    const particleCount = Math.round(params.particleCount);
    const l = clamp((t - 0.02) / 0.86, 0, 1);
    if (l > 0 && l < 1 && particleCount > 0) {
      const distCurve = easeOut(l);
      ctx.lineCap = 'round';
      for (let i = 0; i < particleCount; i++) {
        const r1 = pr(i + 101), r2 = pr(i + 211), r3 = pr(i + 307);
        const az = (i / particleCount) * Math.PI * 2 + (r1 - 0.5) * 0.55;
        const el = (r2 - 0.38) * 1.05;
        const speed = 0.72 + r3 * 0.88;
        const dNow = distCurve * speed;
        const grav = l * l * 0.30;
        const p = proj3(Math.cos(az) * dNow, el * dNow - grav, Math.sin(az) * dNow);

        const trailFrac = Math.max(0.05, params.debrisLength * 0.36);
        const lPrev = Math.max(0, l - trailFrac * (0.45 + r1 * 0.65));
        const dPrev = easeOut(lPrev) * speed;
        const gPrev = lPrev * lPrev * 0.30;
        const tp = proj3(Math.cos(az) * dPrev, el * dPrev - gPrev, Math.sin(az) * dPrev);

        const alpha = Math.pow(1 - l, 0.9) * (0.65 + 0.35 * r2);
        if (alpha <= 0.02) continue;
        const col = mixHexColors(hotCol, outerCol, clamp(l * 1.35, 0, 1));
        const headR = Math.max(1.1, (1 - l * 0.62) * (R * 0.036 + r3 * R * 0.032));

        // Incandescent streak
        const sg = ctx.createLinearGradient(tp.x, tp.y, p.x, p.y);
        sg.addColorStop(0,   hexWithAlpha(outerCol, 0));
        sg.addColorStop(0.6, hexWithAlpha(col, alpha * 0.78));
        sg.addColorStop(1,   hexWithAlpha('#ffffff', alpha));
        ctx.strokeStyle = sg;
        ctx.lineWidth = headR * 1.1;
        ctx.beginPath();
        ctx.moveTo(tp.x, tp.y);
        ctx.lineTo(p.x, p.y);
        ctx.stroke();

        // Tumbling fiery shrapnel chunk on every 4th particle, glowing ember dot on others
        if (i % 4 === 0 && l < 0.75) {
          const rot = l * 9 + i;
          const cR = Math.cos(rot) * headR * 1.5, sR = Math.sin(rot) * headR * 1.5;
          ctx.fillStyle = hexWithAlpha(col, alpha * 0.95);
          ctx.beginPath();
          ctx.moveTo(p.x + cR, p.y + sR);
          ctx.lineTo(p.x - sR * 0.65, p.y + cR * 0.65);
          ctx.lineTo(p.x - cR * 0.9, p.y - sR * 0.9);
          ctx.lineTo(p.x + sR * 0.5, p.y - cR * 0.5);
          ctx.closePath();
          ctx.fill();
        } else {
          ctx.fillStyle = hexWithAlpha('#ffffff', alpha * 0.95);
          ctx.beginPath();
          ctx.arc(p.x, p.y, headR * 0.9, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // ── 7. Blinding Initial Detonation Flash & Jagged Blast Spikes (t: 0.0 -> 0.22) ──
    if (t < 0.22) {
      const fT = t / 0.22;
      const flashAlpha = fT < 0.20 ? (0.72 + 0.28 * (fT / 0.20)) : Math.pow(1 - (fT - 0.20) / 0.80, 1.55);
      const starR = R * (0.62 + easeOutQuart(fT) * 1.05);
      if (flashAlpha > 0.01) {
        const rays = 14;
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * Math.PI * 2 + (pr(i + 5) - 0.5) * 0.22;
          const isMajor = (i % 3 === 0);
          const len = starR * (isMajor ? (0.95 + 0.30 * pr(i + 11)) : (0.48 + 0.34 * pr(i + 23)));
          const halfW = starR * (isMajor ? 0.11 : 0.06);
          const ca = Math.cos(a), sa = Math.sin(a);
          const rg = ctx.createLinearGradient(center.x, center.y, center.x + ca * len, center.y + sa * len);
          rg.addColorStop(0,    hexWithAlpha('#ffffff', flashAlpha));
          rg.addColorStop(0.45, hexWithAlpha(coreCol,   flashAlpha * 0.68));
          rg.addColorStop(1,    hexWithAlpha(outerCol,  0));
          ctx.fillStyle = rg;
          ctx.beginPath();
          ctx.moveTo(center.x - sa * halfW, center.y + ca * halfW);
          ctx.lineTo(center.x + ca * len,   center.y + sa * len);
          ctx.lineTo(center.x + sa * halfW, center.y - ca * halfW);
          ctx.closePath();
          ctx.fill();
        }
        const fg = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, starR * 0.72);
        fg.addColorStop(0,    hexWithAlpha('#ffffff', flashAlpha));
        fg.addColorStop(0.40, hexWithAlpha(hotCol,    flashAlpha * 0.82));
        fg.addColorStop(0.78, hexWithAlpha(coreCol,   flashAlpha * 0.35));
        fg.addColorStop(1,    hexWithAlpha(outerCol,  0));
        ctx.fillStyle = fg;
        ctx.beginPath();
        ctx.arc(center.x, center.y, starR * 0.72, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  RR_ANIMATION_REGISTRY.push({
    id:           'explosion',
    name:         'Explosion',
    categoryId: 'elements',
    defaultBlend: 'lighter',
    description:  'Radial explosion burst with hot core flash, expanding shockwave ring, debris particles, and smoke dissipation.',
    render:       renderExplosionFrame,
    noRandomize:  ['centerX', 'centerY'],
    params: [
      { key: 'coreColor',      label: 'Core Color',      type: 'color',  default: '#ffee44' },
      { key: 'outerColor',     label: 'Outer Color',     type: 'color',  default: '#cc2200' },
      { key: 'centerX',        label: 'Center X',        type: 'slider', min: 0,   max: 1.0,  step: 0.02, default: 0.5  },
      { key: 'centerY',        label: 'Center Y',        type: 'slider', min: 0,   max: 1.0,  step: 0.02, default: 0.5  },
      { key: 'maxRadius',      label: 'Max Radius',      type: 'slider', min: 0.1, max: 1.0,  step: 0.02, default: 0.45 },
      { key: 'particleCount',  label: 'Particle Count',  type: 'slider', min: 8,   max: 80,   step: 1,    default: 24   },
      { key: 'shockwaveRings', label: 'Shockwave Rings', type: 'slider', min: 1,   max: 5,    step: 1,    default: 2    },
      { key: 'smokeCount',     label: 'Smoke Count',     type: 'slider', min: 0,   max: 20,   step: 1,    default: 8    },
      { key: 'debrisLength',   label: 'Debris Length',   type: 'slider', min: 0,   max: 1,    step: 0.05, default: 0.5  },
      ...SYMBOL3D_ROTATION_PARAMS.map(p => p.key === 'tiltX' ? { ...p, default: -70 } : p)
    ]
  });

}());
