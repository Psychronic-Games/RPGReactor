/**
 * RRAssemblyModel - data model, GLB importer, and unified geometry compiler
 * for Forge › 3D Assembly Builder.
 *
 * Compiles an assembly of modular blocks, imported project GLBs, and
 * Image-to-3D generated meshes (with per-part non-uniform scaling, rotation,
 * overlapping offsets, X-mirror symmetry, and PBR materials) into one clean
 * skinned mesh bundle ready for Three.js preview, GLB export, and sprite sheets.
 */
(function(root) {
    'use strict';

    const need = (name, file) => root[name] || (typeof require === 'function' ? require(file) : null);
    const CM = need('RRContainerMesh', '../Props/ContainerMesh.js');
    const SP = need('RRStructurePaint', '../Props/StructurePaint.js');
    const Blocks = need('RRAssemblyBlocks', './AssemblyBlocks.js');
    const Glb = need('RRCharacterGlb', '../Character3D/CharacterGlb.js');
    const Opt = need('RRGlbOptimizer', '../../utils/GlbOptimizer.js');
    const { norm, cross } = CM.vec;

    const clamp = (v, lo, hi, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : d; };
    const hex = (v, d) => (/^#[0-9a-f]{6}$/i.test(String(v || '')) ? String(v).toLowerCase() : d);
    const MAT_IDS = new Set(Blocks.MATERIALS.map(m => m[0]));
    const MOTION_MODES = [
        ['none', 'None (Static)'],
        ['spin_x', 'Spin X (Wheels / Rollers)'],
        ['spin_y', 'Spin Y (Turret / Rotor)'],
        ['spin_z', 'Spin Z (Propeller / Turbine)'],
        ['stride', 'Walk / Run Stride (Legs & Arms)'],
        ['stride_opp', 'Counter-Stride (Opposite Phase)'],
        ['hover', 'Hover / Bob'],
        ['sway', 'Sway / Scan'],
        ['tilt', 'Tilt / Aim (Pitch)'],
        ['piston', 'Piston / Pulse'],
        ['recoil', 'Recoil (Attack Clip)']
    ];
    const MOTION_IDS = new Set(MOTION_MODES.map(m => m[0]));
    const ASSEMBLY_POSES = [
        { id: 'idle', name: 'Idle', label: 'Idle', dur: 2.0, loop: true },
        { id: 'walk', name: 'Walk', label: 'Walk', dur: 1.1, loop: true },
        { id: 'run', name: 'Run', label: 'Run', dur: 0.72, loop: true },
        { id: 'attack', name: 'Attack', label: 'Attack', dur: 0.85, loop: false },
        { id: 'guard', name: 'Guard', label: 'Guard', dur: 1.0, loop: true },
        { id: 'cast', name: 'Cast', label: 'Cast / Charge', dur: 1.0, loop: true },
        { id: 'jump', name: 'Jump', label: 'Jump', dur: 0.9, loop: false },
        { id: 'hit', name: 'Hit', label: 'Damage', dur: 0.65, loop: false },
        { id: 'victory', name: 'Victory', label: 'Victory', dur: 1.2, loop: true },
        { id: 'down', name: 'Down', label: 'Down / KO', dur: 1.0, loop: false }
    ];

    let nextUid = 1;
    function uid() { return 'p' + (Date.now().toString(36).slice(-4)) + (nextUid++).toString(36); }

    function newPart(blockId, overrides) {
        const spec = Blocks.BLOCK_MAP.get(blockId) || Blocks.BLOCKS[0];
        const o = overrides || {};
        return normalizePart(Object.assign({
            id: o.id || uid(),
            name: o.name || spec.label,
            block: blockId === 'glb' || blockId === 'ai3d' ? blockId : spec.id,
            pos: o.pos || [0, (spec.defScale[1] || 1) * 0.5, 0],
            rot: o.rot || [0, 0, 0],
            scale: o.scale || spec.defScale.slice(),
            mirrorX: !!o.mirrorX,
            material: o.material || spec.defMat || 'titanium',
            color: o.color || spec.defColor || '#5c728a',
            trim: o.trim || spec.defTrim || ((spec.defMat === 'wood' || spec.defMat === 'stone') ? '#4a3d33' : '#3a4654'),
            roughness: o.roughness ?? spec.defRough ?? (spec.defMat === 'glass' ? 0.12 : spec.defMat === 'chrome' ? 0.16 : spec.defMat === 'rubber' || spec.defMat === 'stone' ? 0.88 : spec.defMat === 'wood' ? 0.72 : 0.45),
            metalness: o.metalness ?? spec.defMetal ?? (spec.defMat === 'chrome' ? 0.94 : spec.defMat === 'rubber' || spec.defMat === 'wood' || spec.defMat === 'stone' ? 0.04 : spec.defMat === 'glass' ? 0.2 : 0.52),
            opacity: o.opacity ?? (spec.defMat === 'glass' ? 0.48 : 1),
            emissive: o.emissive ?? (spec.defMat === 'glow' ? 1.8 : spec.defMat === 'screen' ? 1.35 : 0),
            wear: o.wear ?? 0.14,
            visible: o.visible !== false,
            locked: !!o.locked,
            parentId: typeof o.parentId === 'string' ? o.parentId : '',
            attachBone: typeof o.attachBone === 'string' ? o.attachBone : '',
            motion: MOTION_IDS.has(o.motion) ? o.motion : 'none',
            motionSpeed: o.motionSpeed ?? 1,
            motionAmp: o.motionAmp ?? 1,
            uvScale: o.uvScale ?? 1,
            customTex: o.customTex || null,
            customNormal: o.customNormal || null,
            sourcePath: o.sourcePath || '',
            meshData: o.meshData || null
        }, o));
    }

    function normalizeCustomImg(raw) {
        if (!raw || typeof raw !== 'object' || typeof raw.b64 !== 'string' || !raw.b64) return null;
        return {
            name: typeof raw.name === 'string' ? raw.name.slice(0, 80) : 'texture.png',
            mime: typeof raw.mime === 'string' && /^image\/(png|jpeg|webp)$/i.test(raw.mime) ? raw.mime.toLowerCase() : 'image/png',
            b64: raw.b64
        };
    }

    function normalizePart(raw, idx) {
        const p = raw && typeof raw === 'object' ? raw : {};
        const isCustom = p.block === 'glb' || p.block === 'ai3d';
        const block = isCustom ? p.block : (Blocks.BLOCK_MAP.has(p.block) ? p.block : 'box');
        const spec = Blocks.BLOCK_MAP.get(block);
        const pos = Array.isArray(p.pos) ? p.pos : [0, 0.5, 0];
        const rot = Array.isArray(p.rot) ? p.rot : [0, 0, 0];
        const sc = Array.isArray(p.scale) ? p.scale : (spec ? spec.defScale : [1, 1, 1]);
        const material = MAT_IDS.has(p.material) ? p.material : (spec && spec.defMat) || 'titanium';
        return {
            id: typeof p.id === 'string' && p.id ? p.id : ('p' + ((idx || 0) + 1)),
            name: typeof p.name === 'string' && p.name.trim() ? p.name.slice(0, 48) : (spec ? spec.label : 'Imported Mesh'),
            block,
            pos: [clamp(pos[0], -20, 20, 0), clamp(pos[1], -10, 30, 0.5), clamp(pos[2], -20, 20, 0)],
            rot: [clamp(rot[0], -180, 180, 0), clamp(rot[1], -180, 180, 0), clamp(rot[2], -180, 180, 0)],
            scale: [clamp(sc[0], 0.05, 16, 1), clamp(sc[1], 0.05, 16, 1), clamp(sc[2], 0.05, 16, 1)],
            mirrorX: !!p.mirrorX,
            material,
            color: hex(p.color, (spec && spec.defColor) || '#5c728a'),
            trim: hex(p.trim, (spec && spec.defTrim) || ((material === 'wood' || material === 'stone') ? '#4a3d33' : '#3a4654')),
            roughness: clamp(p.roughness, 0.05, 1, material === 'glass' ? 0.12 : material === 'chrome' ? 0.16 : material === 'rubber' || material === 'stone' ? 0.88 : material === 'wood' ? 0.72 : 0.45),
            metalness: clamp(p.metalness, 0, 1, material === 'chrome' ? 0.94 : material === 'rubber' || material === 'wood' || material === 'stone' ? 0.04 : 0.50),
            opacity: clamp(p.opacity, 0.12, 1, material === 'glass' ? 0.48 : 1),
            emissive: clamp(p.emissive, 0, 3, material === 'glow' ? 1.8 : material === 'screen' ? 1.35 : 0),
            wear: clamp(p.wear, 0, 1, 0.14),
            visible: p.visible !== false,
            locked: !!p.locked,
            parentId: typeof p.parentId === 'string' ? p.parentId.slice(0, 64) : '',
            attachBone: typeof p.attachBone === 'string' ? p.attachBone.slice(0, 80) : '',
            motion: MOTION_IDS.has(p.motion) ? p.motion : 'none',
            motionSpeed: clamp(p.motionSpeed, -4, 4, 1),
            motionAmp: clamp(p.motionAmp, 0.05, 3, 1),
            uvScale: clamp(p.uvScale, 0.1, 8, 1),
            customTex: normalizeCustomImg(p.customTex),
            customNormal: normalizeCustomImg(p.customNormal),
            sourcePath: typeof p.sourcePath === 'string' ? p.sourcePath.slice(0, 260) : '',
            meshData: p.meshData && Array.isArray(p.meshData.positions) && Array.isArray(p.meshData.index) ? p.meshData : null
        };
    }

    function normalize(input) {
        const r = input && typeof input === 'object' ? input : {};
        const rawParts = Array.isArray(r.parts) ? r.parts : Blocks.TEMPLATES[0].parts;
        const seen = new Set();
        const parts = rawParts.map((p, idx) => {
            const np = normalizePart(p, idx);
            while (seen.has(np.id)) np.id = uid();
            seen.add(np.id);
            return np;
        });
        // Sanitize parentId references (must exist, not self, and acyclic)
        const byId = new Map(parts.map(p => [p.id, p]));
        for (const p of parts) {
            if (!p.parentId || p.parentId === p.id || !byId.has(p.parentId)) {
                p.parentId = '';
                continue;
            }
            const visited = new Set([p.id]);
            let cur = byId.get(p.parentId);
            let cyclic = false;
            while (cur) {
                if (visited.has(cur.id)) { cyclic = true; break; }
                visited.add(cur.id);
                cur = cur.parentId ? byId.get(cur.parentId) : null;
            }
            if (cyclic) p.parentId = '';
        }
        return {
            kind: 'assembly',
            version: 1,
            groundOnExport: r.groundOnExport !== false,
            rootMotion: r.rootMotion !== false,
            parts
        };
    }

    /** Return Set of all descendant part IDs below `rootId`. */
    function getDescendants(parts, rootId) {
        const desc = new Set();
        if (!Array.isArray(parts) || !rootId) return desc;
        let added = true;
        while (added) {
            added = false;
            for (const p of parts) {
                if (!desc.has(p.id) && (p.parentId === rootId || desc.has(p.parentId))) {
                    desc.add(p.id);
                    added = true;
                }
            }
        }
        return desc;
    }

    /** Order parts in parent-first DFS tree order with nesting depth `[{ part, depth }]`. */
    function orderHierarchy(parts) {
        if (!Array.isArray(parts) || !parts.length) return [];
        const byId = new Map(parts.map(p => [p.id, p]));
        const children = new Map();
        const roots = [];
        for (const p of parts) {
            if (p.parentId && p.parentId !== p.id && byId.has(p.parentId)) {
                if (!children.has(p.parentId)) children.set(p.parentId, []);
                children.get(p.parentId).push(p);
            } else {
                roots.push(p);
            }
        }
        const out = [];
        const seen = new Set();
        const walk = (p, depth) => {
            if (seen.has(p.id)) return;
            seen.add(p.id);
            out.push({ part: p, depth });
            for (const ch of children.get(p.id) || []) walk(ch, depth + 1);
        };
        for (const rt of roots) walk(rt, 0);
        for (const p of parts) if (!seen.has(p.id)) walk(p, 0);
        return out;
    }

    /**
     * Reorder and/or re-parent `dragId` relative to `targetId` (`'before' | 'into' | 'after' | 'root-end'`).
     * Returns true if the hierarchy or order changed, false if invalid (self, descendant cycle, or rigOwner nest).
     */
    function reparentAndReorder(parts, dragId, targetId, mode, rigOwnerId) {
        if (!Array.isArray(parts) || !dragId) return false;
        const fromIdx = parts.findIndex(p => p.id === dragId);
        if (fromIdx < 0) return false;
        const dragged = parts[fromIdx];
        if (mode === 'root-end') {
            dragged.parentId = '';
            parts.splice(fromIdx, 1);
            parts.push(dragged);
            return true;
        }
        if (!targetId || targetId === dragId) return false;
        const desc = getDescendants(parts, dragId);
        if (desc.has(targetId)) return false;
        const target = parts.find(p => p.id === targetId);
        if (!target) return false;
        if (mode === 'into') {
            if (rigOwnerId && targetId === rigOwnerId) return false;
            dragged.parentId = targetId;
            parts.splice(fromIdx, 1);
            const tIdx = parts.findIndex(p => p.id === targetId);
            parts.splice(tIdx + 1, 0, dragged);
            return true;
        }
        // 'before' or 'after': adopt target's parentId (dropping beside a root un-parents cleanly!)
        const nextParent = target.parentId || '';
        if (nextParent && (nextParent === dragId || desc.has(nextParent))) return false;
        dragged.parentId = nextParent;
        parts.splice(fromIdx, 1);
        const tIdx = parts.findIndex(p => p.id === targetId);
        parts.splice(mode === 'before' ? tIdx : tIdx + 1, 0, dragged);
        return true;
    }

    function fromTemplate(templateId) {
        const tpl = Blocks.TEMPLATES.find(t => t.id === templateId) || Blocks.TEMPLATES[0];
        return normalize({ kind: 'assembly', parts: tpl.parts.map((p, i) => ({ ...p, id: 'p' + (i + 1) })) });
    }

    // ── 4x4 Matrix Math (Column-Major, glTF / Three.js convention) ──────────
    function matIdentity() { return [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }
    function matMul(a, b) {
        const o = new Array(16);
        for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) {
            o[c * 4 + r] = a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3];
        }
        return o;
    }
    function matFromTRS(t, q, s) {
        const x = q[0], y = q[1], z = q[2], w = q[3];
        const x2 = x + x, y2 = y + y, z2 = z + z;
        const xx = x * x2, xy = x * y2, xz = x * z2, yy = y * y2, yz = y * z2, zz = z * z2;
        const wx = w * x2, wy = w * y2, wz = w * z2;
        return [
            (1 - (yy + zz)) * s[0], (xy + wz) * s[0], (xz - wy) * s[0], 0,
            (xy - wz) * s[1], (1 - (xx + zz)) * s[1], (yz + wx) * s[1], 0,
            (xz + wy) * s[2], (yz - wx) * s[2], (1 - (xx + yy)) * s[2], 0,
            t[0], t[1], t[2], 1
        ];
    }
    function matTransformPoint(m, p) {
        return [
            m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
            m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
            m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14]
        ];
    }
    function matTransformNormal(m, n) {
        return norm([
            m[0] * n[0] + m[4] * n[1] + m[8] * n[2],
            m[1] * n[0] + m[5] * n[1] + m[9] * n[2],
            m[2] * n[0] + m[6] * n[1] + m[10] * n[2]
        ]);
    }
    /** General 4x4 column-major matrix inversion (exact for any affine/TRS matrix). */
    function matInvert(m) {
        const inv = new Array(16);
        const a00 = m[0], a01 = m[1], a02 = m[2], a03 = m[3];
        const a10 = m[4], a11 = m[5], a12 = m[6], a13 = m[7];
        const a20 = m[8], a21 = m[9], a22 = m[10], a23 = m[11];
        const a30 = m[12], a31 = m[13], a32 = m[14], a33 = m[15];
        const b00 = a00 * a11 - a01 * a10, b01 = a00 * a12 - a02 * a10, b02 = a00 * a13 - a03 * a10;
        const b03 = a01 * a12 - a02 * a11, b04 = a01 * a13 - a03 * a11, b05 = a02 * a13 - a03 * a12;
        const b06 = a20 * a31 - a21 * a30, b07 = a20 * a32 - a22 * a30, b08 = a20 * a33 - a23 * a30;
        const b09 = a21 * a32 - a22 * a31, b10 = a21 * a33 - a23 * a31, b11 = a22 * a33 - a23 * a32;
        let det = b00 * b11 - b01 * b10 + b02 * b09 + b03 * b08 - b04 * b07 + b05 * b06;
        if (!Number.isFinite(det) || Math.abs(det) < 1e-12) return matIdentity();
        det = 1 / det;
        inv[0] = (a11 * b11 - a12 * b10 + a13 * b09) * det;
        inv[1] = (a02 * b10 - a01 * b11 - a03 * b09) * det;
        inv[2] = (a31 * b05 - a32 * b04 + a33 * b03) * det;
        inv[3] = (a22 * b04 - a21 * b05 - a23 * b03) * det;
        inv[4] = (a12 * b08 - a10 * b11 - a13 * b07) * det;
        inv[5] = (a00 * b11 - a02 * b08 + a03 * b07) * det;
        inv[6] = (a32 * b02 - a30 * b05 - a33 * b01) * det;
        inv[7] = (a20 * b05 - a22 * b02 + a23 * b01) * det;
        inv[8] = (a10 * b10 - a11 * b08 + a13 * b06) * det;
        inv[9] = (a01 * b08 - a00 * b10 - a03 * b06) * det;
        inv[10] = (a30 * b04 - a31 * b02 + a33 * b00) * det;
        inv[11] = (a21 * b02 - a20 * b04 - a23 * b00) * det;
        inv[12] = (a11 * b07 - a10 * b09 - a12 * b06) * det;
        inv[13] = (a00 * b09 - a01 * b07 + a02 * b06) * det;
        inv[14] = (a31 * b01 - a30 * b03 - a32 * b00) * det;
        inv[15] = (a20 * b03 - a21 * b01 + a22 * b00) * det;
        return inv;
    }
    function quatNorm(q) {
        const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
        return [q[0] / l, q[1] / l, q[2] / l, q[3] / l];
    }
    function quatMul(a, b) {
        return [
            a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1],
            a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
            a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3],
            a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]
        ];
    }
    function quatFromAxisAngle(ax, ay, az, angle) {
        const s = Math.sin(angle * 0.5);
        return [ax * s, ay * s, az * s, Math.cos(angle * 0.5)];
    }
    function quatRotateVec(q, v) {
        const qx = q[0], qy = q[1], qz = q[2], qw = q[3];
        const vx = v[0], vy = v[1], vz = v[2];
        const ix = qw * vx + qy * vz - qz * vy;
        const iy = qw * vy + qz * vx - qx * vz;
        const iz = qw * vz + qx * vy - qy * vx;
        const iw = -qx * vx - qy * vy - qz * vz;
        return [
            ix * qw + iw * -qx + iy * -qz - iz * -qy,
            iy * qw + iw * -qy + iz * -qx - ix * -qz,
            iz * qw + iw * -qz + ix * -qy - iy * -qx
        ];
    }
    function quatFromMat3(m00, m01, m02, m10, m11, m12, m20, m21, m22) {
        const tr = m00 + m11 + m22;
        let q;
        if (tr > 0) {
            const s = Math.sqrt(tr + 1) * 2;
            q = [(m21 - m12) / s, (m02 - m20) / s, (m10 - m01) / s, 0.25 * s];
        } else if (m00 > m11 && m00 > m22) {
            const s = Math.sqrt(1 + m00 - m11 - m22) * 2;
            q = [0.25 * s, (m01 + m10) / s, (m02 + m20) / s, (m21 - m12) / s];
        } else if (m11 > m22) {
            const s = Math.sqrt(1 + m11 - m00 - m22) * 2;
            q = [(m01 + m10) / s, 0.25 * s, (m12 + m21) / s, (m02 - m20) / s];
        } else {
            const s = Math.sqrt(1 + m22 - m00 - m11) * 2;
            q = [(m02 + m20) / s, (m12 + m21) / s, 0.25 * s, (m10 - m01) / s];
        }
        return quatNorm(q);
    }
    function matDecomposeTRS(m) {
        const t = [m[12], m[13], m[14]];
        let sx = Math.hypot(m[0], m[1], m[2]) || 1;
        const sy = Math.hypot(m[4], m[5], m[6]) || 1;
        const sz = Math.hypot(m[8], m[9], m[10]) || 1;
        const det = m[0] * (m[5] * m[10] - m[6] * m[9]) - m[4] * (m[1] * m[10] - m[2] * m[9]) + m[8] * (m[1] * m[6] - m[2] * m[5]);
        if (det < 0) sx = -sx;
        const r = quatFromMat3(
            m[0] / sx, m[4] / sy, m[8] / sz,
            m[1] / sx, m[5] / sy, m[9] / sz,
            m[2] / sx, m[6] / sy, m[10] / sz
        );
        return { t, r, s: [sx, sy, sz] };
    }
    function isIdentityQuat(q) {
        return !q || (Math.abs(q[0]) < 1e-5 && Math.abs(q[1]) < 1e-5 && Math.abs(q[2]) < 1e-5 && Math.abs(Math.abs(q[3]) - 1) < 1e-5);
    }
    function isUnitScale(s) {
        return !s || (Math.abs(s[0] - 1) < 1e-4 && Math.abs(s[1] - 1) < 1e-4 && Math.abs(s[2] - 1) < 1e-4);
    }

    /** Euler XYZ (degrees) + scale + translate helper. */
    function eulerMatrix(pos, rotDeg, sc) {
        const rx = rotDeg[0] * Math.PI / 180, ry = rotDeg[1] * Math.PI / 180, rz = rotDeg[2] * Math.PI / 180;
        const cx = Math.cos(rx), sx = Math.sin(rx), cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz);
        // R = Ry * Rx * Rz (standard yaw-pitch-roll feel for vehicles & spacecraft!)
        const m00 = cy * cz + sy * sx * sz, m01 = -cy * sz + sy * sx * cz, m02 = sy * cx;
        const m10 = cx * sz, m11 = cx * cz, m12 = -sx;
        const m20 = -sy * cz + cy * sx * sz, m21 = sy * sz + cy * sx * cz, m22 = cy * cx;
        const mat4 = [
            m00 * sc[0], m10 * sc[0], m20 * sc[0], 0,
            m01 * sc[1], m11 * sc[1], m21 * sc[1], 0,
            m02 * sc[2], m12 * sc[2], m22 * sc[2], 0,
            pos[0], pos[1], pos[2], 1
        ];
        const rot3 = [m00, m01, m02, m10, m11, m12, m20, m21, m22];
        const quat = quatFromMat3(m00, m01, m02, m10, m11, m12, m20, m21, m22);
        return {
            mat4,
            rot3,
            quat,
            point: p => {
                const px = p[0] * sc[0], py = p[1] * sc[1], pz = p[2] * sc[2];
                return [
                    m00 * px + m01 * py + m02 * pz + pos[0],
                    m10 * px + m11 * py + m12 * pz + pos[1],
                    m20 * px + m21 * py + m22 * pz + pos[2]
                ];
            },
            normal: n => {
                const nx = n[0] / Math.max(1e-4, sc[0]), ny = n[1] / Math.max(1e-4, sc[1]), nz = n[2] / Math.max(1e-4, sc[2]);
                return norm([
                    m00 * nx + m01 * ny + m02 * nz,
                    m10 * nx + m11 * ny + m12 * nz,
                    m20 * nx + m21 * ny + m22 * nz
                ]);
            }
        };
    }

    /** Decompose a 3x3 rotation matrix (row-major) back into Ry*Rx*Rz degrees `[rx, ry, rz]`. */
    function eulerDegFromRot3(r) {
        const r2d = 180 / Math.PI;
        const sx = Math.max(-1, Math.min(1, -r[5]));
        const rx = Math.asin(sx);
        let ry, rz;
        if (Math.abs(Math.cos(rx)) > 1e-5) {
            ry = Math.atan2(r[2], r[8]);
            rz = Math.atan2(r[3], r[4]);
        } else {
            ry = Math.atan2(-r[6], r[0]);
            rz = 0;
        }
        const wrap = d => {
            let a = Math.round(d * 100) / 100;
            while (a > 180) a -= 360;
            while (a < -180) a += 360;
            return Math.abs(a) < 1e-4 ? 0 : a;
        };
        return [wrap(rx * r2d), wrap(ry * r2d), wrap(rz * r2d)];
    }

    /** Rigidly orbit & rotate a child `(childPos, childRotDeg)` around `pivot` by `R_new * R_old^T`. */
    function rotatePointAndEuler(childPos, childRotDeg, pivot, oldRotDeg, newRotDeg) {
        const a = eulerMatrix([0, 0, 0], oldRotDeg, [1, 1, 1]).rot3;
        const b = eulerMatrix([0, 0, 0], newRotDeg, [1, 1, 1]).rot3;
        // d = b * a^T
        const d = new Array(9);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            d[r * 3 + c] = b[r * 3] * a[c * 3] + b[r * 3 + 1] * a[c * 3 + 1] + b[r * 3 + 2] * a[c * 3 + 2];
        }
        const ox = childPos[0] - pivot[0], oy = childPos[1] - pivot[1], oz = childPos[2] - pivot[2];
        const nextPos = [
            Math.round((pivot[0] + d[0] * ox + d[1] * oy + d[2] * oz) * 1000) / 1000,
            Math.round((pivot[1] + d[3] * ox + d[4] * oy + d[5] * oz) * 1000) / 1000,
            Math.round((pivot[2] + d[6] * ox + d[7] * oy + d[8] * oz) * 1000) / 1000
        ];
        const ch = eulerMatrix([0, 0, 0], childRotDeg, [1, 1, 1]).rot3;
        const nR = new Array(9);
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
            nR[r * 3 + c] = d[r * 3] * ch[c] + d[r * 3 + 1] * ch[3 + c] + d[r * 3 + 2] * ch[6 + c];
        }
        return { pos: nextPos, rot: eulerDegFromRot3(nR) };
    }

    // ── GLB Importer (parses any project .glb into clean assembly meshData) ─
    const COMP_COUNT = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 };
    const COMP_BYTES = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };

    function readAccessor(json, bin, idx) {
        if (idx == null || !json.accessors || !json.accessors[idx]) return null;
        const acc = json.accessors[idx];
        const bv = json.bufferViews[acc.bufferView];
        if (!bv) return null;
        const comps = COMP_COUNT[acc.type] || 1;
        const cBytes = COMP_BYTES[acc.componentType] || 4;
        const stride = bv.byteStride || (comps * cBytes);
        const base = (bv.byteOffset || 0) + (acc.byteOffset || 0);
        const dv = new DataView(bin.buffer, bin.byteOffset, bin.byteLength);
        const out = new Float32Array(acc.count * comps);
        const normDiv = acc.normalized ? ({ 5120: 127, 5121: 255, 5122: 32767, 5123: 65535 }[acc.componentType] || 1) : 1;
        for (let i = 0; i < acc.count; i++) {
            const off = base + i * stride;
            for (let k = 0; k < comps; k++) {
                const o = off + k * cBytes;
                let v = 0;
                if (acc.componentType === 5126) v = dv.getFloat32(o, true);
                else if (acc.componentType === 5125) v = dv.getUint32(o, true);
                else if (acc.componentType === 5123) v = dv.getUint16(o, true);
                else if (acc.componentType === 5122) v = dv.getInt16(o, true);
                else if (acc.componentType === 5121) v = dv.getUint8(o);
                else if (acc.componentType === 5120) v = dv.getInt8(o);
                out[i * comps + k] = v / normDiv;
            }
        }
        return { data: out, count: acc.count, comps };
    }

    /** Compute smooth/area-weighted vertex normals if a mesh lacks them. */
    function computeNormals(pos, index) {
        const N = new Float32Array(pos.length);
        for (let t = 0; t < index.length; t += 3) {
            const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
            const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
            const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
            const fn = cross(e1, e2);
            for (const v of [a, b, c]) { N[v] += fn[0]; N[v + 1] += fn[1]; N[v + 2] += fn[2]; }
        }
        for (let i = 0; i < N.length; i += 3) {
            const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
            N[i] /= l; N[i + 1] /= l; N[i + 2] /= l;
        }
        return N;
    }

    /** Encode Uint8Array to base64 (Node or browser). */
    function bytesToBase64(bytes) {
        if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
        let binStr = '';
        const chunk = 0x8000;
        for (let i = 0; i < bytes.length; i += chunk) binStr += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        return btoa(binStr);
    }

    function detectImageMime(bytes, declared) {
        if (declared && /^image\/(png|jpeg|jpg|webp)$/i.test(declared)) return declared.toLowerCase().replace('image/jpg', 'image/jpeg');
        if (bytes.length >= 4 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
        if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xd8) return 'image/jpeg';
        if (bytes.length >= 12 && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45) return 'image/webp';
        return 'image/png';
    }

    function linearToHex(rgb) {
        const toByte = v => Math.max(0, Math.min(255, Math.round((v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(Math.max(0, v), 1 / 2.4) - 0.055) * 255)));
        return '#' + [rgb[0] ?? 1, rgb[1] ?? 1, rgb[2] ?? 1].map(c => toByte(c).toString(16).padStart(2, '0')).join('');
    }

    /**
     * Parse raw `.glb` Uint8Array/Buffer into a normalized, centered serializable meshData
     * `{ positions, normals, uvs, colors?, joints?, weights?, index, originalSize, boundsMinY, images?, submeshes?, skeleton? }`.
     * Preserves embedded PBR textures, rigged skeleton (`skins[0]`, `JOINTS_0`/`WEIGHTS_0`), and animation clips!
     */
    function importGlbBytes(bytes) {
        if (!Opt || !Opt.parseGlb) throw new Error('GLB parser unavailable');
        const { json, bin } = Opt.parseGlb(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
        const nodes = json.nodes || [], meshes = json.meshes || [], mats = json.materials || [];
        const rawTextures = json.textures || [], rawImages = json.images || [];
        const sceneIdx = json.scene ?? 0;
        const roots = (json.scenes && json.scenes[sceneIdx] && json.scenes[sceneIdx].nodes) || nodes.map((_, i) => i);

        // Pre-walk node graph so we know every node's world matrix & parent (needed for skeleton extraction)
        const nodeWorld = new Array(nodes.length);
        const nodeLocal = new Array(nodes.length);
        const nodeParent = new Int32Array(nodes.length).fill(-1);
        const walkNodes = (ni, parentIdx, parentM) => {
            const nd = nodes[ni]; if (!nd) return;
            nodeParent[ni] = parentIdx;
            const local = Array.isArray(nd.matrix) && nd.matrix.length === 16
                ? nd.matrix
                : matFromTRS(nd.translation || [0, 0, 0], nd.rotation || [0, 0, 0, 1], nd.scale || [1, 1, 1]);
            const world = matMul(parentM, local);
            nodeLocal[ni] = local;
            nodeWorld[ni] = world;
            for (const ch of nd.children || []) walkNodes(ch, ni, world);
        };
        for (const rIdx of roots) walkNodes(rIdx, -1, matIdentity());

        // Check for a rigged skeleton (skins[0])
        const skin0 = Array.isArray(json.skins) && json.skins[0] && Array.isArray(json.skins[0].joints) && json.skins[0].joints.length > 0
            ? json.skins[0] : null;
        const jointByNode = new Map();
        if (skin0) skin0.joints.forEach((ni, j) => jointByNode.set(ni, j));

        // Helper: resolve glTF texture index -> extracted image entry index
        const extractedImages = [];
        const imageMap = new Map();
        const resolveTexImage = texIdx => {
            if (texIdx == null || !rawTextures[texIdx]) return null;
            const texDef = rawTextures[texIdx];
            const srcIdx = texDef.source ?? texDef.extensions?.EXT_texture_webp?.source;
            if (srcIdx == null || !rawImages[srcIdx]) return null;
            if (imageMap.has(srcIdx)) return imageMap.get(srcIdx);
            const imgDef = rawImages[srcIdx];
            let mime = null, b64 = null;
            if (imgDef.bufferView != null && json.bufferViews && json.bufferViews[imgDef.bufferView]) {
                const bv = json.bufferViews[imgDef.bufferView];
                const off = bv.byteOffset || 0;
                const slice = bin.subarray(off, off + bv.byteLength);
                mime = detectImageMime(slice, imgDef.mimeType);
                b64 = bytesToBase64(slice);
            } else if (typeof imgDef.uri === 'string' && imgDef.uri.startsWith('data:')) {
                const m = /^data:([^;,]+);base64,(.+)$/i.exec(imgDef.uri);
                if (m) { mime = m[1].toLowerCase(); b64 = m[2]; }
            }
            if (!b64) return null;
            const outIdx = extractedImages.length;
            extractedImages.push({ mime, b64 });
            imageMap.set(srcIdx, outIdx);
            return outIdx;
        };

        const posAll = [], normAll = [], uvAll = [], colAll = [], jointAll = [], weightAll = [], idxAll = [];
        const subMap = new Map();
        let hasColors = false;
        let hasAnyTexture = false;
        let hasSkinWeights = false;
        let vertOffset = 0;

        const getSubBucket = matIdx => {
            const key = matIdx == null ? -1 : matIdx;
            if (subMap.has(key)) return subMap.get(key);
            const mat = matIdx != null ? mats[matIdx] : null;
            const pbr = (mat && mat.pbrMetallicRoughness) || {};
            const bc = pbr.baseColorFactor || [1, 1, 1, 1];
            const textureIdx = resolveTexImage(pbr.baseColorTexture?.index);
            const mrIdx = resolveTexImage(pbr.metallicRoughnessTexture?.index);
            const normalIdx = resolveTexImage(mat?.normalTexture?.index);
            const emissiveIdx = resolveTexImage(mat?.emissiveTexture?.index);
            if (textureIdx != null || mrIdx != null || normalIdx != null || emissiveIdx != null) hasAnyTexture = true;
            const ef = mat?.emissiveFactor;
            const hasEmissive = emissiveIdx != null || (Array.isArray(ef) && (ef[0] > 0.001 || ef[1] > 0.001 || ef[2] > 0.001));
            const bucket = {
                positions: [], normals: [], uvs: [], colors: [], joints: [], weights: [], index: [],
                hasVertColors: false, hasSkin: false, vertOffset: 0,
                mat: {
                    color: linearToHex(bc),
                    opacity: bc[3] ?? 1,
                    roughness: pbr.roughnessFactor ?? (mrIdx != null ? 1 : 0.6),
                    metalness: pbr.metallicFactor ?? (mrIdx != null ? 1 : 0.1),
                    doubleSided: !!mat?.doubleSided,
                    cutout: mat?.alphaMode === 'MASK',
                    alphaCutoff: mat?.alphaCutoff ?? 0.5,
                    blend: mat?.alphaMode === 'BLEND',
                    textureIdx,
                    mrIdx,
                    normalIdx,
                    normalScale: mat?.normalTexture?.scale ?? 1,
                    emissiveIdx,
                    emissive: hasEmissive ? linearToHex(ef || [1, 1, 1]) : null,
                    emissiveIntensity: mat?.extensions?.KHR_materials_emissive_strength?.emissiveStrength ?? 1
                }
            };
            subMap.set(key, bucket);
            return bucket;
        };

        const visit = (nodeIdx) => {
            const nd = nodes[nodeIdx]; if (!nd) return;
            const world = nodeWorld[nodeIdx] || matIdentity();
            if (nd.mesh != null && meshes[nd.mesh]) {
                const isSkinnedNode = skin0 && nd.skin === 0;
                for (const prim of meshes[nd.mesh].primitives || []) {
                    if (prim.mode != null && prim.mode !== 4) continue; // triangles only
                    const posAcc = readAccessor(json, bin, prim.attributes && prim.attributes.POSITION);
                    if (!posAcc || !posAcc.count) continue;
                    const normAcc = readAccessor(json, bin, prim.attributes.NORMAL);
                    const uvAcc = readAccessor(json, bin, prim.attributes.TEXCOORD_0);
                    const colAcc = readAccessor(json, bin, prim.attributes.COLOR_0);
                    const jAcc = isSkinnedNode ? readAccessor(json, bin, prim.attributes.JOINTS_0) : null;
                    const wAcc = isSkinnedNode ? readAccessor(json, bin, prim.attributes.WEIGHTS_0) : null;
                    const primSkinned = !!(jAcc && wAcc);
                    if (primSkinned) hasSkinWeights = true;
                    const idxAcc = prim.indices != null ? readAccessor(json, bin, prim.indices) : null;

                    const mat = prim.material != null ? mats[prim.material] : null;
                    const bc = (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor) || [0.78, 0.80, 0.84, 1];
                    if (colAcc || (mat && mat.pbrMetallicRoughness && mat.pbrMetallicRoughness.baseColorFactor)) hasColors = true;
                    const sub = getSubBucket(prim.material);
                    if (colAcc) sub.hasVertColors = true;
                    if (primSkinned) sub.hasSkin = true;

                    // Per glTF 2.0 §3.7.3.2: skinned meshes ignore their mesh node's transform (skin joints drive them)
                    const useWorld = primSkinned ? matIdentity() : world;
                    const localPos = new Float32Array(posAcc.count * 3);
                    const localNorm = normAcc ? new Float32Array(posAcc.count * 3) : null;
                    for (let i = 0; i < posAcc.count; i++) {
                        const p = matTransformPoint(useWorld, [posAcc.data[i * 3], posAcc.data[i * 3 + 1], posAcc.data[i * 3 + 2]]);
                        localPos[i * 3] = p[0]; localPos[i * 3 + 1] = p[1]; localPos[i * 3 + 2] = p[2];
                        if (localNorm) {
                            const nn = matTransformNormal(useWorld, [normAcc.data[i * 3], normAcc.data[i * 3 + 1], normAcc.data[i * 3 + 2]]);
                            localNorm[i * 3] = nn[0]; localNorm[i * 3 + 1] = nn[1]; localNorm[i * 3 + 2] = nn[2];
                        }
                    }
                    const indices = idxAcc ? Uint32Array.from(idxAcc.data) : Uint32Array.from({ length: posAcc.count }, (_, i) => i);
                    const finalNorm = localNorm || computeNormals(localPos, indices);
                    for (let i = 0; i < posAcc.count; i++) {
                        const px = localPos[i * 3], py = localPos[i * 3 + 1], pz = localPos[i * 3 + 2];
                        const nx = finalNorm[i * 3], ny = finalNorm[i * 3 + 1], nz = finalNorm[i * 3 + 2];
                        const u = uvAcc ? uvAcc.data[i * 2] : 0, v = uvAcc ? uvAcc.data[i * 2 + 1] : 0;
                        posAll.push(px, py, pz);
                        normAll.push(nx, ny, nz);
                        uvAll.push(u, v);
                        sub.positions.push(px, py, pz);
                        sub.normals.push(nx, ny, nz);
                        sub.uvs.push(u, v);
                        if (colAcc) {
                            const cc = colAcc.comps;
                            const cr = colAcc.data[i * cc], cg = colAcc.data[i * cc + 1], cb = colAcc.data[i * cc + 2];
                            colAll.push(cr * bc[0], cg * bc[1], cb * bc[2]);
                            sub.colors.push(cr, cg, cb);
                        } else {
                            colAll.push(bc[0], bc[1], bc[2]);
                            sub.colors.push(1, 1, 1);
                        }
                        if (primSkinned) {
                            const j0 = Math.round(jAcc.data[i * 4]), j1 = Math.round(jAcc.data[i * 4 + 1]),
                                  j2 = Math.round(jAcc.data[i * 4 + 2]), j3 = Math.round(jAcc.data[i * 4 + 3]);
                            let w0 = wAcc.data[i * 4], w1 = wAcc.data[i * 4 + 1], w2 = wAcc.data[i * 4 + 2], w3 = wAcc.data[i * 4 + 3];
                            const ws = w0 + w1 + w2 + w3;
                            if (ws > 1e-6) { w0 /= ws; w1 /= ws; w2 /= ws; w3 /= ws; } else { w0 = 1; w1 = w2 = w3 = 0; }
                            jointAll.push(j0, j1, j2, j3);
                            weightAll.push(w0, w1, w2, w3);
                            sub.joints.push(j0, j1, j2, j3);
                            sub.weights.push(w0, w1, w2, w3);
                        } else {
                            jointAll.push(0, 0, 0, 0);
                            weightAll.push(1, 0, 0, 0);
                            sub.joints.push(0, 0, 0, 0);
                            sub.weights.push(1, 0, 0, 0);
                        }
                    }
                    for (let k = 0; k < indices.length; k++) {
                        idxAll.push(indices[k] + vertOffset);
                        sub.index.push(indices[k] + sub.vertOffset);
                    }
                    vertOffset += posAcc.count;
                    sub.vertOffset += posAcc.count;
                }
            }
            for (const child of nd.children || []) visit(child);
        };
        for (const rIdx of roots) visit(rIdx);
        if (!idxAll.length) throw new Error('GLB contains no triangle geometry');

        // Center at origin and normalize max dimension to 1.0 unit so scaling feels natural
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
        for (let i = 0; i < posAll.length; i += 3) {
            minX = Math.min(minX, posAll[i]); maxX = Math.max(maxX, posAll[i]);
            minY = Math.min(minY, posAll[i + 1]); maxY = Math.max(maxY, posAll[i + 1]);
            minZ = Math.min(minZ, posAll[i + 2]); maxZ = Math.max(maxZ, posAll[i + 2]);
        }
        const cx = (minX + maxX) * 0.5, cy = (minY + maxY) * 0.5, cz = (minZ + maxZ) * 0.5;
        const spanX = maxX - minX, spanY = maxY - minY, spanZ = maxZ - minZ;
        const maxSpan = Math.max(1e-4, spanX, spanY, spanZ);
        const inv = 1 / maxSpan;
        const round4 = v => Math.round(v * 10000) / 10000;
        const round5 = v => Math.round(v * 100000) / 100000;
        const normPos = arr => {
            for (let i = 0; i < arr.length; i += 3) {
                arr[i] = round4((arr[i] - cx) * inv);
                arr[i + 1] = round4((arr[i + 1] - cy) * inv);
                arr[i + 2] = round4((arr[i + 2] - cz) * inv);
            }
        };
        normPos(posAll);
        for (let i = 0; i < normAll.length; i++) normAll[i] = round4(normAll[i]);

        // Extract normalized skeleton & animation clips if this GLB is rigged!
        let skeleton = null;
        if (skin0 && hasSkinWeights) {
            const normMat = [inv, 0, 0, 0, 0, inv, 0, 0, 0, 0, inv, 0, -cx * inv, -cy * inv, -cz * inv, 1];
            const normMatInv = [maxSpan, 0, 0, 0, 0, maxSpan, 0, 0, 0, 0, maxSpan, 0, cx, cy, cz, 1];
            const ibmAcc = skin0.inverseBindMatrices != null ? readAccessor(json, bin, skin0.inverseBindMatrices) : null;
            const skBones = [];
            const rootJoints = new Set();
            const rootAncestors = new Map();

            for (let j = 0; j < skin0.joints.length; j++) {
                const ni = skin0.joints[j];
                const nd = nodes[ni] || {};
                const pNode = nodeParent[ni];
                const parent = pNode >= 0 && jointByNode.has(pNode) ? jointByNode.get(pNode) : -1;
                const worldM = nodeWorld[ni] || matIdentity();
                const headNorm = matTransformPoint(normMat, [worldM[12], worldM[13], worldM[14]]).map(round5);
                const ibmRaw = ibmAcc ? Array.from(ibmAcc.data.subarray(j * 16, j * 16 + 16)) : matInvert(worldM);
                const ibmNorm = matMul(ibmRaw, normMatInv).map(round5);

                let localT, localR, localS;
                if (parent < 0) {
                    rootJoints.add(j);
                    const ancM = pNode >= 0 && nodeWorld[pNode] ? nodeWorld[pNode] : matIdentity();
                    rootAncestors.set(j, ancM);
                    const trs = matDecomposeTRS(matMul(normMat, worldM));
                    localT = trs.t.map(round5);
                    localR = isIdentityQuat(trs.r) ? null : trs.r.map(round5);
                    localS = isUnitScale(trs.s) ? null : trs.s.map(round5);
                } else {
                    const trs = matDecomposeTRS(nodeLocal[ni] || matIdentity());
                    localT = trs.t.map(round5);
                    localR = isIdentityQuat(trs.r) ? null : trs.r.map(round5);
                    localS = isUnitScale(trs.s) ? null : trs.s.map(round5);
                }
                skBones.push({
                    name: nd.name || ('Bone_' + j),
                    parent,
                    head: headNorm,
                    localT,
                    localR,
                    localS,
                    ibm: ibmNorm
                });
            }

            // Extract animation clips targeting joints in skin0
            const skClips = [];
            for (const anim of json.animations || []) {
                const tracks = [];
                for (const ch of anim.channels || []) {
                    if (!ch.target || ch.target.node == null) continue;
                    const jIdx = jointByNode.get(ch.target.node);
                    if (jIdx == null) continue;
                    const pathName = ch.target.path;
                    if (pathName !== 'rotation' && pathName !== 'translation' && pathName !== 'scale') continue;
                    const smp = anim.samplers && anim.samplers[ch.sampler];
                    if (!smp) continue;
                    const tAcc = readAccessor(json, bin, smp.input);
                    const vAcc = readAccessor(json, bin, smp.output);
                    if (!tAcc || !vAcc || !tAcc.count) continue;
                    const times = Array.from(tAcc.data, round4);
                    // Handle CUBICSPLINE (3 values per keyframe: inTangent, value, outTangent) by extracting middle value
                    const isCubic = smp.interpolation === 'CUBICSPLINE';
                    const stride = pathName === 'rotation' ? 4 : 3;
                    const values = [];
                    const ancM = rootJoints.has(jIdx) ? matMul(normMat, rootAncestors.get(jIdx)) : null;
                    const ancTRS = ancM ? matDecomposeTRS(ancM) : null;
                    for (let k = 0; k < tAcc.count; k++) {
                        const base = isCubic ? (k * 3 + 1) * stride : k * stride;
                        if (pathName === 'rotation') {
                            let q = [vAcc.data[base], vAcc.data[base + 1], vAcc.data[base + 2], vAcc.data[base + 3]];
                            if (ancTRS && !isIdentityQuat(ancTRS.r)) q = quatNorm(quatMul(ancTRS.r, q));
                            values.push(round5(q[0]), round5(q[1]), round5(q[2]), round5(q[3]));
                        } else if (pathName === 'translation') {
                            let p = [vAcc.data[base], vAcc.data[base + 1], vAcc.data[base + 2]];
                            if (ancM) p = matTransformPoint(ancM, p);
                            values.push(round5(p[0]), round5(p[1]), round5(p[2]));
                        } else {
                            let s = [vAcc.data[base], vAcc.data[base + 1], vAcc.data[base + 2]];
                            if (ancTRS) s = [s[0] * ancTRS.s[0], s[1] * ancTRS.s[1], s[2] * ancTRS.s[2]];
                            values.push(round5(s[0]), round5(s[1]), round5(s[2]));
                        }
                    }
                    tracks.push({ bone: jIdx, path: pathName, times, values });
                }
                if (tracks.length) skClips.push({ name: anim.name || ('Clip_' + (skClips.length + 1)), tracks });
            }
            skeleton = { bones: skBones, clips: skClips };
        }

        const submeshes = (hasAnyTexture || subMap.size > 1 || hasSkinWeights)
            ? Array.from(subMap.values()).filter(s => s.index.length > 0).map(s => {
                normPos(s.positions);
                return {
                    positions: s.positions,
                    normals: s.normals.map(round4),
                    uvs: s.uvs.map(round4),
                    colors: s.hasVertColors ? s.colors.map(v => Math.round(v * 1000) / 1000) : null,
                    joints: hasSkinWeights ? s.joints : null,
                    weights: hasSkinWeights ? s.weights.map(round4) : null,
                    index: s.index,
                    mat: s.mat
                };
            })
            : null;

        return {
            positions: posAll,
            normals: normAll,
            uvs: uvAll.map(round4),
            colors: hasColors ? colAll.map(v => Math.round(v * 1000) / 1000) : null,
            joints: hasSkinWeights ? jointAll : null,
            weights: hasSkinWeights ? weightAll.map(round4) : null,
            index: idxAll,
            originalSize: [round4(spanX), round4(spanY), round4(spanZ)],
            boundsMinY: round4((minY - cy) * inv),
            images: extractedImages.length ? extractedImages : null,
            submeshes,
            skeleton
        };
    }

    /** Object-local scaled planar UVs so textures stay locked onto each part when moved or rotated. */
    function applyLocalUv(mesh, partScale, uvScale) {
        const P = mesh.positions, N = mesh.normals, T = mesh.uvs, s = uvScale || 0.7;
        const sx = partScale ? partScale[0] : 1, sy = partScale ? partScale[1] : 1, sz = partScale ? partScale[2] : 1;
        for (let i = 0; i < P.length / 3; i++) {
            const x = P[i * 3] * sx, y = P[i * 3 + 1] * sy, z = P[i * 3 + 2] * sz;
            const ax = Math.abs(N[i * 3]), ay = Math.abs(N[i * 3 + 1]), az = Math.abs(N[i * 3 + 2]);
            if (ay >= ax && ay >= az) {
                T[i * 2] = (x + 0.5 * sx) * s;
                T[i * 2 + 1] = (z + 0.5 * sz) * s;
            } else if (ax >= az) {
                T[i * 2] = (z + 0.5 * sz) * s;
                T[i * 2 + 1] = (0.5 * sy - y) * s;
            } else {
                T[i * 2] = (x + 0.5 * sx) * s;
                T[i * 2 + 1] = (0.5 * sy - y) * s;
            }
        }
        return mesh;
    }

    /** Create a mirrored copy of a mesh across X = 0 with properly reversed triangle winding. */
    function mirrorMeshX(mesh) {
        const out = CM.copy(mesh);
        for (let i = 0; i < out.positions.length; i += 3) {
            out.positions[i] = -out.positions[i];
            out.normals[i] = -out.normals[i];
        }
        for (let t = 0; t < out.index.length; t += 3) {
            const tmp = out.index[t + 1];
            out.index[t + 1] = out.index[t + 2];
            out.index[t + 2] = tmp;
        }
        if (mesh.colors) out.colors = Float32Array.from(mesh.colors);
        return out;
    }

    /** Find the opposite-side bone name for Mirror X symmetry (LeftArm <-> RightArm, etc.). */
    function findMirrorBone(bones, boneIdx) {
        if (!bones || !bones[boneIdx]) return boneIdx;
        const name = bones[boneIdx].name || '';
        const swaps = [
            [/^Left/, 'Right'], [/^Right/, 'Left'],
            [/^left/, 'right'], [/^right/, 'left'],
            [/([._-])L$/, '$1R'], [/([._-])R$/, '$1L'],
            [/([._-])l$/, '$1r'], [/([._-])r$/, '$1l'],
            [/^L([._-])/, 'R$1'], [/^R([._-])/, 'L$1'],
            [/Left/, 'Right'], [/Right/, 'Left']
        ];
        for (const [re, rep] of swaps) {
            if (!re.test(name)) continue;
            const target = name.replace(re, rep);
            const found = bones.findIndex(b => b.name === target);
            if (found >= 0) return found;
        }
        return boneIdx;
    }

    /** Distance squared from point p to segment a..b. */
    function distSqPointSeg(p, a, b) {
        const abx = b[0] - a[0], aby = b[1] - a[1], abz = b[2] - a[2];
        const apx = p[0] - a[0], apy = p[1] - a[1], apz = p[2] - a[2];
        const abLenSq = abx * abx + aby * aby + abz * abz;
        const t = abLenSq > 1e-8 ? Math.max(0, Math.min(1, (apx * abx + apy * aby + apz * abz) / abLenSq)) : 0;
        const dx = p[0] - (a[0] + abx * t), dy = p[1] - (a[1] + aby * t), dz = p[2] - (a[2] + abz * t);
        return dx * dx + dy * dy + dz * dz;
    }

    /** Pick the nearest skeleton bone to world point `center` using bone-to-child segments. */
    function findNearestBone(bones, center, maxBoneCount) {
        const count = Math.min(bones.length, maxBoneCount || bones.length);
        if (count <= 1) return 0;
        const firstChild = new Int32Array(count).fill(-1);
        for (let i = 0; i < count; i++) {
            const p = bones[i].parent;
            if (p >= 0 && p < count && firstChild[p] < 0) firstChild[p] = i;
        }
        let bestIdx = 0, bestD2 = Infinity;
        for (let i = 0; i < count; i++) {
            const a = bones[i].head;
            const ch = firstChild[i];
            let b = a;
            if (ch >= 0) {
                const c = bones[ch].head;
                // Stop slightly before the child joint so parts placed at/past a joint bind to the child (e.g., Head over Neck)
                b = [a[0] + (c[0] - a[0]) * 0.85, a[1] + (c[1] - a[1]) * 0.85, a[2] + (c[2] - a[2]) * 0.85];
            } else if (bones[i].parent >= 0) {
                // Leaf bones (Head, Hand, ToeBase) extend outward past their joint along the parent->joint axis
                const p = bones[bones[i].parent].head;
                const dx = a[0] - p[0], dy = a[1] - p[1], dz = a[2] - p[2];
                const len = Math.hypot(dx, dy, dz);
                const ext = /head/i.test(bones[i].name || '') ? 0.16 : Math.min(0.10, len * 0.5);
                if (len > 1e-4) b = [a[0] + (dx / len) * ext, a[1] + (dy / len) * ext, a[2] + (dz / len) * ext];
            }
            // Slightly prefer major body/limb/head bones over tiny finger joints when equidistant
            const isFinger = /Thumb|Index|Middle|Ring|Pinky|Finger/i.test(bones[i].name || '');
            const d2 = distSqPointSeg(center, a, b) * (isFinger ? 1.35 : 1.0);
            if (d2 < bestD2) { bestD2 = d2; bestIdx = i; }
        }
        return bestIdx;
    }

    /** Compute world matrices of all bones in a flat skeleton array. */
    function computeBoneWorlds(bones) {
        const worlds = new Array(bones.length);
        const calc = i => {
            if (worlds[i]) return worlds[i];
            const b = bones[i];
            const t = b.localTranslation || (b.parent >= 0 ? [b.head[0] - bones[b.parent].head[0], b.head[1] - bones[b.parent].head[1], b.head[2] - bones[b.parent].head[2]] : b.head);
            const r = b.localRotation || [0, 0, 0, 1];
            const s = b.localScale || [1, 1, 1];
            const local = matFromTRS(t, r, s);
            worlds[i] = b.parent >= 0 ? matMul(calc(b.parent), local) : local;
            return worlds[i];
        };
        for (let i = 0; i < bones.length; i++) calc(i);
        return worlds;
    }

    /** Generate keyframe tracks for a procedural motion bone over `duration` seconds for a given RPG pose. */
    function buildMotionTracks(mb, duration, clipSpeedScale, poseId) {
        const pose = String(poseId || 'idle').toLowerCase();
        if (pose === 'down') return [];
        const dur = Math.max(0.4, duration || 2.0);
        const rawSpeed = (mb.speed || 1) * (clipSpeedScale || 1);
        const dir = rawSpeed < 0 ? -1 : 1;
        const speedAbs = Math.max(0.25, Math.abs(rawSpeed));
        const ampMul = clamp(mb.amp ?? 1, 0.05, 3, 1);
        const phase = (mb.phaseOffset || 0) * Math.PI * 2;
        const baseT = mb.baseLocalT || [0, 0, 0];
        const baseR = mb.baseLocalR || [0, 0, 0, 1];
        const cycles = Math.max(1, Math.round(dur * speedAbs * 0.5));
        const steps = Math.max(12, cycles * 12);
        const times = new Array(steps + 1);
        for (let i = 0; i <= steps; i++) times[i] = Math.round((dur * i / steps) * 10000) / 10000;

        if (mb.motion === 'stride' || mb.motion === 'stride_opp') {
            // Alternating bipedal/quadruped limb stride: rests clean in Idle/Guard, swings smoothly in Walk/Run/Attack/Jump
            if (pose === 'idle' || pose === 'guard') return [];
            const strideSteps = 16;
            const sTimes = new Array(strideSteps + 1);
            const values = [];
            const baseAmp = pose === 'run' ? 0.72 : pose === 'walk' ? 0.46 : pose === 'attack' ? 0.52 : pose === 'jump' ? 0.42 : 0.24;
            const amp = baseAmp * ampMul * dir;
            for (let i = 0; i <= strideSteps; i++) {
                const u = i / strideSteps;
                sTimes[i] = Math.round((dur * u) * 10000) / 10000;
                let ang = 0;
                if (pose === 'attack') {
                    ang = Math.sin(u * Math.PI) * amp * (mb.phaseOffset ? -0.6 : 1.0);
                } else if (pose === 'jump') {
                    ang = Math.sin(u * Math.PI) * amp * (mb.phaseOffset ? 0.7 : -0.7);
                } else {
                    ang = Math.sin(u * Math.PI * 2 + phase) * amp;
                }
                const q = quatNorm(quatMul(quatFromAxisAngle(1, 0, 0, ang), baseR));
                values.push(q[0], q[1], q[2], q[3]);
            }
            return [{ bone: mb.boneIndex, path: 'rotation', times: sTimes, values }];
        }
        if (mb.motion === 'spin_x' || mb.motion === 'spin_y' || mb.motion === 'spin_z') {
            // Drive wheels (spin_x) stand still when parked in Idle or Guard, and roll briskly in Walk/Run!
            if (mb.motion === 'spin_x' && (pose === 'idle' || pose === 'guard' || pose === 'cast')) return [];
            const ax = mb.motion === 'spin_x' ? 1 : 0;
            const ay = mb.motion === 'spin_y' ? 1 : 0;
            const az = mb.motion === 'spin_z' ? 1 : 0;
            const values = [];
            for (let i = 0; i <= steps; i++) {
                const ang = (i / steps) * Math.PI * 2 * cycles * dir;
                const q = quatNorm(quatMul(baseR, quatFromAxisAngle(ax, ay, az, ang)));
                values.push(q[0], q[1], q[2], q[3]);
            }
            return [{ bone: mb.boneIndex, path: 'rotation', times, values }];
        }
        if (mb.motion === 'sway') {
            const values = [];
            const amp = 0.62 * ampMul * dir * (pose === 'attack' ? 1.25 : 1.0);
            for (let i = 0; i <= steps; i++) {
                const ang = Math.sin((i / steps) * Math.PI * 2 * cycles + phase) * amp;
                const q = quatNorm(quatMul(baseR, quatFromAxisAngle(0, 1, 0, ang)));
                values.push(q[0], q[1], q[2], q[3]);
            }
            return [{ bone: mb.boneIndex, path: 'rotation', times, values }];
        }
        if (mb.motion === 'tilt') {
            const values = [];
            const amp = 0.38 * ampMul * dir * (pose === 'attack' ? 1.35 : pose === 'run' ? 1.2 : 1.0);
            for (let i = 0; i <= steps; i++) {
                const ang = Math.sin((i / steps) * Math.PI * 2 * cycles + phase) * amp;
                const q = quatNorm(quatMul(quatFromAxisAngle(1, 0, 0, ang), baseR));
                values.push(q[0], q[1], q[2], q[3]);
            }
            return [{ bone: mb.boneIndex, path: 'rotation', times, values }];
        }
        if (mb.motion === 'hover') {
            const values = [];
            const amp = 0.085 * ampMul * dir;
            for (let i = 0; i <= steps; i++) {
                const dy = Math.sin((i / steps) * Math.PI * 2 * cycles) * amp;
                values.push(baseT[0], baseT[1] + dy, baseT[2]);
            }
            return [{ bone: mb.boneIndex, path: 'translation', times, values }];
        }
        if (mb.motion === 'piston') {
            const values = [];
            const amp = 0.10 * ampMul * dir;
            // Slide along this bone's own local Z axis (works cleanly even on tilted/mounted cannon barrels!)
            const axis = quatRotateVec(baseR, [0, 0, 1]);
            for (let i = 0; i <= steps; i++) {
                const dz = Math.sin((i / steps) * Math.PI * 2 * cycles) * amp;
                values.push(baseT[0] + axis[0] * dz, baseT[1] + axis[1] * dz, baseT[2] + axis[2] * dz);
            }
            return [{ bone: mb.boneIndex, path: 'translation', times, values }];
        }
        if (mb.motion === 'recoil') {
            // Sharp kick backward into turret base (-localZ) then smooth hydraulic recovery to rest!
            const shots = Math.max(1, Math.round(speedAbs));
            const rSteps = Math.max(24, shots * 24);
            const rTimes = new Array(rSteps + 1);
            const values = [];
            const amp = 0.32 * ampMul * dir;
            const axis = quatRotateVec(baseR, [0, 0, 1]);
            const kickCurve = u => {
                if (u < 0.08 || u >= 0.80) return 0;
                if (u < 0.16) {
                    const t = (u - 0.08) / 0.08;
                    return -(1 - (1 - t) * (1 - t)); // snappy ease-out kick into breech
                }
                if (u < 0.24) {
                    const t = (u - 0.16) / 0.08;
                    return -1.0 + 0.06 * t; // brief peak recoil dwell
                }
                const t = (u - 0.24) / 0.56;
                const s = t * t * (3 - 2 * t); // smooth hydraulic return
                return -0.94 * (1 - s);
            };
            for (let i = 0; i <= rSteps; i++) {
                rTimes[i] = Math.round((dur * i / rSteps) * 10000) / 10000;
                const u = (i === rSteps) ? 1.0 : ((i / rSteps) * shots) % 1;
                const dz = kickCurve(u) * amp;
                values.push(baseT[0] + axis[0] * dz, baseT[1] + axis[1] * dz, baseT[2] + axis[2] * dz);
            }
            return [{ bone: mb.boneIndex, path: 'translation', times: rTimes, values }];
        }
        return [];
    }

    /** Generate expressive whole-body RPG pose tracks on bone 0 (Root) so any custom assembly animates cleanly in 3D & 2D sprites. */
    function buildRootPoseTracks(poseId, duration, height, baseT) {
        const dur = Math.max(0.4, duration || 1.0);
        const H = Math.max(0.6, Math.min(4.5, height || 1.6));
        const bx = baseT ? baseT[0] : 0, by = baseT ? baseT[1] : 0, bz = baseT ? baseT[2] : 0;
        const steps = 20;
        const times = new Array(steps + 1);
        const tVals = [], rVals = [];
        const d2r = Math.PI / 180;
        const eulerQ = (rx, ry, rz) => {
            const qy = quatFromAxisAngle(0, 1, 0, ry * d2r);
            const qx = quatFromAxisAngle(1, 0, 0, rx * d2r);
            const qz = quatFromAxisAngle(0, 0, 1, rz * d2r);
            return quatNorm(quatMul(quatMul(qy, qx), qz));
        };
        for (let i = 0; i <= steps; i++) {
            const u = i / steps;
            times[i] = Math.round((dur * u) * 10000) / 10000;
            let dx = 0, dy = 0, dz = 0, rx = 0, ry = 0, rz = 0;
            const s1 = Math.sin(u * Math.PI * 2), c1 = Math.cos(u * Math.PI * 2);
            const s2 = Math.sin(u * Math.PI * 4);
            if (poseId === 'idle') {
                dy = (0.5 - 0.5 * c1) * H * 0.015;
                rx = s1 * 1.2;
            } else if (poseId === 'walk') {
                dy = Math.abs(s1) * H * 0.044;
                rz = s1 * 3.8;
                rx = 3.5 + s2 * 1.8;
                ry = -s1 * 3.0;
            } else if (poseId === 'run') {
                dy = Math.abs(s1) * H * 0.072;
                rz = s1 * 5.6;
                rx = 11.5 + s2 * 2.8;
                ry = -s1 * 5.0;
                dz = (0.5 - 0.5 * c1) * H * 0.035;
            } else if (poseId === 'attack') {
                // Crisp windup -> lunge strike -> clean settle
                if (u < 0.24) {
                    const k = Math.sin((u / 0.24) * Math.PI * 0.5);
                    rx = -8 * k; ry = -11 * k; dz = -H * 0.06 * k; dy = -H * 0.02 * k;
                } else if (u < 0.44) {
                    const k = (u - 0.24) / 0.20;
                    const e = k * k * (3 - 2 * k);
                    rx = -8 + 23 * e; ry = -11 + 25 * e; dz = (-0.06 + 0.23 * e) * H; dy = (-0.02 + 0.06 * Math.sin(k * Math.PI)) * H;
                } else {
                    const k = (u - 0.44) / 0.56;
                    const e = 1 - k * k * (3 - 2 * k);
                    rx = 15 * e; ry = 14 * e; dz = 0.17 * H * e;
                }
            } else if (poseId === 'guard') {
                const pulse = 0.5 - 0.5 * c1;
                dy = -H * (0.045 + 0.012 * pulse);
                rx = -6.5 - 1.5 * pulse;
                ry = 22;
                rz = -3;
                dz = -H * 0.04;
            } else if (poseId === 'cast') {
                dy = H * (0.045 + 0.025 * Math.sin(u * Math.PI * 2));
                rx = -10 + Math.sin(u * Math.PI * 4) * 2.2;
                rz = Math.sin(u * Math.PI * 2) * 3.0;
            } else if (poseId === 'jump') {
                if (u < 0.16) {
                    const k = Math.sin((u / 0.16) * Math.PI);
                    dy = -H * 0.06 * k; rx = 8 * k;
                } else if (u < 0.84) {
                    const k = (u - 0.16) / 0.68;
                    const arc = Math.sin(k * Math.PI);
                    dy = H * 0.28 * arc;
                    rx = -12 * Math.sin(k * Math.PI * 1.15);
                } else {
                    const k = Math.sin(((u - 0.84) / 0.16) * Math.PI);
                    dy = -H * 0.045 * k; rx = 6 * k;
                }
            } else if (poseId === 'hit') {
                const shock = u < 0.25 ? (u / 0.25) : Math.max(0, 1 - (u - 0.25) / 0.75);
                const e = shock * shock * (3 - 2 * shock);
                rx = -18 * e;
                rz = 11 * e;
                dz = -H * 0.14 * e;
                dy = H * 0.03 * Math.sin(u * Math.PI);
            } else if (poseId === 'victory') {
                const hop = Math.abs(Math.sin(u * Math.PI * 2));
                dy = H * 0.11 * hop;
                rx = -10 * hop;
                ry = Math.sin(u * Math.PI * 2) * 14;
                rz = Math.sin(u * Math.PI * 2) * 5;
            } else if (poseId === 'down') {
                const k = Math.min(1, u / 0.45);
                const e = k * k * (3 - 2 * k);
                rz = 68 * e;
                rx = 16 * e;
                dy = -H * 0.18 * e;
            }
            const q = eulerQ(rx, ry, rz);
            tVals.push(bx + dx, by + dy, bz + dz);
            rVals.push(q[0], q[1], q[2], q[3]);
        }
        return [
            { bone: 0, path: 'translation', times, values: tVals },
            { bone: 0, path: 'rotation', times, values: rVals }
        ];
    }

    /** Concatenate two meshes' vertex buffers, preserving colors, joints, and weights. */
    function concatSkinnedPair(a, b) {
        const merged = CM.merge([a, b]);
        if (a.colors && b.colors) {
            const col = new Float32Array(a.colors.length + b.colors.length);
            col.set(a.colors, 0);
            col.set(b.colors, a.colors.length);
            merged.colors = col;
        }
        if (a.joints && b.joints) {
            const J = new Uint16Array(a.joints.length + b.joints.length);
            J.set(a.joints, 0);
            J.set(b.joints, a.joints.length);
            merged.joints = J;
        }
        if (a.weights && b.weights) {
            const W = new Float32Array(a.weights.length + b.weights.length);
            W.set(a.weights, 0);
            W.set(b.weights, a.weights.length);
            merged.weights = W;
        }
        return merged;
    }

    /** Build the full assembly into Three.js / GLB-ready parts + skeleton + animations + PBR textures. */
    function build(input, cache, options) {
        const r = normalize(input);
        const c = cache || {};
        const opt = options || {};
        const texSize = clamp(opt.textureSize || 384, 64, 512);
        const textures = {};
        if (!c.texCache) c.texCache = new Map();

        const putTexCache = (key, val) => {
            if (c.texCache.has(key)) c.texCache.delete(key);
            c.texCache.set(key, val);
            if (c.texCache.size > 64) {
                const oldest = c.texCache.keys().next().value;
                if (oldest !== undefined) c.texCache.delete(oldest);
            }
        };

        const getSurfaceMaps = (style, color, trim, wear) => {
            const key = `${style}|${color}|${trim}|${wear.toFixed(2)}|${texSize}`;
            let maps = c.texCache.get(key);
            if (!maps) {
                const prefix = 'asm-' + key.replace(/[^a-z0-9]/gi, '').slice(0, 22);
                maps = SP.surfaceMaps({ style, color, trim, wear, density: 1.0, seed: 42, size: texSize, prefix });
                putTexCache(key, maps);
            }
            textures[maps.albedo.name] = maps.albedo;
            textures[maps.normal.name] = maps.normal;
            textures[maps.surface.name] = maps.surface;
            return maps;
        };

        const getScreenTex = (color, trim) => {
            const key = `scr|${color}|${trim}|${texSize}`;
            let tex = c.texCache.get(key);
            if (!tex) {
                tex = SP.screenMaps({ pattern: 'bars', lightColor: color, accent: '#ff2e97', trim, seed: 77, size: texSize });
                tex = Object.assign({}, tex, { name: 'asm-scr-' + color.slice(1) + '.png' });
                putTexCache(key, tex);
            }
            textures[tex.name] = tex;
            return tex;
        };

        // 1. Check for a primary rigged character GLB in the assembly
        const rigOwner = r.parts.find(p => p.visible && p.block === 'glb' && p.meshData && p.meshData.skeleton && Array.isArray(p.meshData.skeleton.bones) && p.meshData.skeleton.bones.length > 0) || null;
        let bones = [{ name: 'Assembly', head: [0, 0, 0], parent: -1 }];
        let clips = [];
        let baseBoneCount = 1;
        let hasRig = false;

        if (rigOwner) {
            hasRig = true;
            const sk = rigOwner.meshData.skeleton;
            const xfRig = eulerMatrix(rigOwner.pos, rigOwner.rot, rigOwner.scale);
            const rigMat = xfRig.mat4;
            const rigMatInv = matInvert(rigMat);
            const rigTRS = matDecomposeTRS(rigMat);
            const rootSet = new Set();

            bones = sk.bones.map((sb, j) => {
                const head = matTransformPoint(rigMat, sb.head);
                const ibm = matMul(sb.ibm, rigMatInv);
                let localTranslation, localRotation, localScale;
                if (sb.parent < 0) {
                    rootSet.add(j);
                    const rawRoot = matFromTRS(sb.localT || [0, 0, 0], sb.localR || [0, 0, 0, 1], sb.localS || [1, 1, 1]);
                    const trs = matDecomposeTRS(matMul(rigMat, rawRoot));
                    localTranslation = trs.t;
                    localRotation = isIdentityQuat(trs.r) ? null : trs.r;
                    localScale = isUnitScale(trs.s) ? null : trs.s;
                } else {
                    localTranslation = (sb.localT || [0, 0, 0]).slice();
                    localRotation = sb.localR ? sb.localR.slice() : null;
                    localScale = sb.localS ? sb.localS.slice() : null;
                }
                return { name: sb.name, parent: sb.parent, head, localTranslation, localRotation, localScale, ibm };
            });
            baseBoneCount = bones.length;

            clips = (sk.clips || []).map(cl => ({
                name: cl.name,
                tracks: (cl.tracks || []).map(tr => {
                    const isRoot = rootSet.has(tr.bone);
                    if (!isRoot) return { bone: tr.bone, path: tr.path, times: tr.times.slice(), values: tr.values.slice() };
                    const vals = [];
                    if (tr.path === 'rotation') {
                        for (let i = 0; i < tr.values.length; i += 4) {
                            let q = [tr.values[i], tr.values[i + 1], tr.values[i + 2], tr.values[i + 3]];
                            if (!isIdentityQuat(rigTRS.r)) q = quatNorm(quatMul(rigTRS.r, q));
                            vals.push(q[0], q[1], q[2], q[3]);
                        }
                    } else if (tr.path === 'translation') {
                        for (let i = 0; i < tr.values.length; i += 3) {
                            const pt = matTransformPoint(rigMat, [tr.values[i], tr.values[i + 1], tr.values[i + 2]]);
                            vals.push(pt[0], pt[1], pt[2]);
                        }
                    } else {
                        for (let i = 0; i < tr.values.length; i += 3) {
                            vals.push(tr.values[i] * rigTRS.s[0], tr.values[i + 1] * rigTRS.s[1], tr.values[i + 2] * rigTRS.s[2]);
                        }
                    }
                    return { bone: tr.bone, path: tr.path, times: tr.times.slice(), values: vals };
                })
            }));
        }

        const baseBoneWorlds = computeBoneWorlds(bones);
        const motionBones = [];
        const resolvedBones = {};
        const usedBoneNames = new Set(bones.map(b => b.name));
        const uniqueBoneName = raw => {
            const clean = String(raw || 'Part').replace(/[^a-zA-Z0-9_-]+/g, '_').slice(0, 32) || 'Part';
            let name = clean, n = 2;
            while (usedBoneNames.has(name)) name = `${clean}_${n++}`;
            usedBoneNames.add(name);
            return name;
        };

        /** Append a new child bone at world `(pivot, boneQuat)` under `parentIdx` for procedural part motion. */
        const addMotionBone = (label, parentIdx, pivot, boneQuat, motion, speed, amp, phaseOffset) => {
            const pWorld = baseBoneWorlds[parentIdx] || matIdentity();
            const pWorldInv = matInvert(pWorld);
            const q = motion === 'hover' || !boneQuat ? [0, 0, 0, 1] : quatNorm(boneQuat);
            const worldBoneM = matFromTRS(pivot, q, [1, 1, 1]);
            const localM = matMul(pWorldInv, worldBoneM);
            const trs = matDecomposeTRS(localM);
            const ibm = matInvert(worldBoneM);
            const idx = bones.length;
            bones.push({
                name: uniqueBoneName(label),
                parent: parentIdx,
                head: pivot.slice(),
                localTranslation: trs.t,
                localRotation: isIdentityQuat(trs.r) ? null : trs.r,
                localScale: isUnitScale(trs.s) ? null : trs.s,
                ibm
            });
            baseBoneWorlds.push(worldBoneM);
            motionBones.push({
                boneIndex: idx,
                motion,
                speed: speed ?? 1,
                amp: amp ?? 1,
                phaseOffset: phaseOffset || 0,
                baseLocalT: trs.t.slice(),
                baseLocalR: trs.r.slice()
            });
            return idx;
        };

        const resolveAttachParent = (p, center) => {
            if (!hasRig) return 0;
            if (p.attachBone === '__root__') return 0;
            if (p.attachBone) {
                const exact = bones.findIndex((b, i) => i < baseBoneCount && b.name === p.attachBone);
                if (exact >= 0) return exact;
            }
            return findNearestBone(bones, center, baseBoneCount);
        };

        // Precompute which hidden parts still act as active pivots for visible descendants
        const partById = new Map(r.parts.map(p => [p.id, p]));
        const neededAncestors = new Set();
        for (const p of r.parts) {
            if (!p.visible) continue;
            let pid = p.parentId;
            while (pid && partById.has(pid) && !neededAncestors.has(pid)) {
                neededAncestors.add(pid);
                pid = partById.get(pid).parentId;
            }
        }

        // Resolve hierarchical bone pair for a part (always called in parent-first tree order!)
        const partBones = new Map();
        const resolvePartBones = (p, center, xf) => {
            const parentPart = p.parentId && partById.get(p.parentId);
            const parEntry = parentPart && partBones.get(parentPart.id);
            let parentIdx, mirParentIdx;
            if (parEntry) {
                const flipSide = !p.mirrorX && parentPart.mirrorX && (p.pos[0] * parentPart.pos[0] < -1e-4);
                parentIdx = flipSide ? parEntry.mirror : parEntry.primary;
                mirParentIdx = p.mirrorX ? parEntry.mirror : parentIdx;
            } else {
                parentIdx = resolveAttachParent(p, center);
                mirParentIdx = p.mirrorX ? findMirrorBone(bones, parentIdx) : parentIdx;
            }
            const pivot = p.pos.slice();
            const mirPivot = [-pivot[0], pivot[1], pivot[2]];
            const mirQuat = p.mirrorX ? eulerMatrix([0, 0, 0], [p.rot[0], -p.rot[1], -p.rot[2]], [1, 1, 1]).quat : xf.quat;

            let bonePair;
            if (p.motion && p.motion !== 'none') {
                const ph1 = p.motion === 'stride_opp' ? 0.5 : 0;
                const ph2 = p.motion === 'stride' ? 0.5 : (p.motion === 'stride_opp' ? 0 : 0);
                const b1 = addMotionBone(p.name, parentIdx, pivot, xf.quat, p.motion, p.motionSpeed, p.motionAmp, ph1);
                const b2 = p.mirrorX ? addMotionBone(p.name + '_R', mirParentIdx, mirPivot, mirQuat, p.motion, p.motionSpeed, p.motionAmp, ph2) : b1;
                bonePair = { primary: b1, mirror: b2 };
            } else {
                bonePair = { primary: parentIdx, mirror: mirParentIdx };
            }
            const inheritsMotion = !!(parEntry && (parEntry.hasMotion || parEntry.inheritsMotion));
            partBones.set(p.id, {
                primary: bonePair.primary,
                mirror: bonePair.mirror,
                hasMotion: !!(p.motion && p.motion !== 'none'),
                inheritsMotion
            });
            resolvedBones[p.id] = {
                boneIndex: parentIdx,
                boneName: bones[parentIdx]?.name || 'Assembly',
                mirrorBoneName: bones[mirParentIdx]?.name || 'Assembly',
                motionBoneIndex: p.motion !== 'none' ? bonePair.primary : null,
                parentPartId: parentPart ? parentPart.id : '',
                parentPartName: parentPart ? parentPart.name : '',
                inheritsMotion
            };
            return bonePair;
        };

        const compiledParts = [];
        const partBounds = {};
        const orderedParts = orderHierarchy(r.parts);

        for (const { part: p } of orderedParts) {
            const xf = eulerMatrix(p.pos, p.rot, p.scale);
            const isRigSelf = !!(rigOwner && p.id === rigOwner.id);
            if (!p.visible) {
                // Hidden part can still act as an invisible pivot/hinge if visible children link to it!
                if (!isRigSelf && neededAncestors.has(p.id)) resolvePartBones(p, p.pos, xf);
                continue;
            }

            // Helper: apply bone skinning (original & optional X-mirror with opposite-side bone or separate motion axle!)
            // When opt.splitMirror is true (interactive viewport preview), return separate meshes per side so GPU live transforms work on mirrored parts!
            const skinAndMirrorList = (merged, rawJoints, rawWeights, bonePair) => {
                if (isRigSelf && rawJoints && rawWeights && rawJoints.length === (merged.positions.length / 3) * 4) {
                    merged.joints = Uint16Array.from(rawJoints);
                    merged.weights = Float32Array.from(rawWeights);
                    return [{ mesh: merged, side: 1 }];
                }
                CM.skin(merged, bonePair.primary);
                if (!p.mirrorX) return [{ mesh: merged, side: 1 }];
                const mir = mirrorMeshX(merged);
                CM.skin(mir, bonePair.mirror);
                if (opt.splitMirror) return [{ mesh: merged, side: 1 }, { mesh: mir, side: -1 }];
                return [{ mesh: concatSkinnedPair(merged, mir), side: 1 }];
            };

            // Textured / multi-material imported GLB path when using its original ('smooth') material
            if ((p.block === 'glb' || p.block === 'ai3d') && p.meshData && p.material === 'smooth' && Array.isArray(p.meshData.submeshes) && p.meshData.submeshes.length) {
                const md = p.meshData;
                const imgs = Array.isArray(md.images) ? md.images : [];
                const imgName = idx => {
                    if (idx == null || !imgs[idx]) return null;
                    const key = `glb-${p.id}-img-${idx}.png`;
                    if (!textures[key]) textures[key] = { mime: imgs[idx].mime, b64: imgs[idx].b64, repeat: true };
                    return key;
                };
                // Transform submeshes first so we have the exact part center for Auto nearest-bone & motion pivot!
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
                const prepared = md.submeshes.map(sm => {
                    const merged = {
                        positions: Float32Array.from(sm.positions),
                        normals: Float32Array.from(sm.normals),
                        uvs: Float32Array.from(sm.uvs || new Array((sm.positions.length / 3) * 2).fill(0)),
                        index: Uint32Array.from(sm.index)
                    };
                    if (sm.colors && sm.colors.length === merged.positions.length) merged.colors = Float32Array.from(sm.colors);
                    CM.transform(merged, xf.point, xf.normal);
                    for (let i = 0; i < merged.positions.length; i += 3) {
                        minX = Math.min(minX, merged.positions[i]); maxX = Math.max(maxX, merged.positions[i]);
                        minY = Math.min(minY, merged.positions[i + 1]); maxY = Math.max(maxY, merged.positions[i + 1]);
                        minZ = Math.min(minZ, merged.positions[i + 2]); maxZ = Math.max(maxZ, merged.positions[i + 2]);
                    }
                    return { sm, merged };
                });

                const center = Number.isFinite(minX) ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5] : p.pos.slice();
                const bonePair = isRigSelf ? { primary: 0, mirror: 0 } : resolvePartBones(p, center, xf);

                prepared.forEach(({ sm, merged }, sIdx) => {
                    const meshList = skinAndMirrorList(merged, sm.joints, sm.weights, bonePair);
                    const smat = sm.mat || {};
                    const texKey = imgName(smat.textureIdx);
                    const mrKey = imgName(smat.mrIdx);
                    const normKey = imgName(smat.normalIdx);
                    const emKey = imgName(smat.emissiveIdx);
                    const matProps = {
                        color: texKey ? '#ffffff' : (smat.color || p.color),
                        roughness: smat.roughness ?? p.roughness,
                        metalness: smat.metalness ?? p.metalness,
                        opacity: clamp((smat.opacity ?? 1) * p.opacity, 0.05, 1, 1),
                        doubleSided: !!(smat.doubleSided || p.opacity < 1),
                        cutout: !!smat.cutout,
                        alphaCutoff: smat.alphaCutoff ?? 0.5,
                        blend: !!smat.blend
                    };
                    if (texKey) matProps.texture = texKey;
                    if (mrKey) matProps.metallicRoughnessTexture = mrKey;
                    if (normKey) { matProps.normalTexture = normKey; matProps.normalScale = smat.normalScale ?? 1; }
                    if (smat.emissive || emKey) {
                        matProps.emissive = smat.emissive || '#ffffff';
                        matProps.emissiveIntensity = Math.max(p.emissive || 0, smat.emissiveIntensity ?? 1);
                        if (emKey) matProps.emissiveTexture = emKey;
                    } else if (p.emissive > 0.01) {
                        matProps.emissive = p.color;
                        matProps.emissiveIntensity = p.emissive;
                    }
                    for (const entry of meshList) {
                        compiledParts.push(Object.assign(entry.mesh, matProps, { name: `${p.name} (mat${sIdx})`, partId: p.id, partSide: entry.side, slot: 'main' }));
                    }
                });
                if (Number.isFinite(minX)) partBounds[p.id] = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
                continue;
            }

            let slots;
            let glowTint = null;
            if ((p.block === 'glb' || p.block === 'ai3d') && p.meshData) {
                const md = p.meshData;
                const raw = {
                    positions: Float32Array.from(md.positions),
                    normals: Float32Array.from(md.normals),
                    uvs: Float32Array.from(md.uvs || new Array((md.positions.length / 3) * 2).fill(0)),
                    index: Uint32Array.from(md.index)
                };
                if (md.colors && md.colors.length === raw.positions.length) raw.colors = Float32Array.from(md.colors);
                if (md.joints && md.weights) { raw.joints = md.joints; raw.weights = md.weights; }
                slots = { main: [raw], trim: [], glass: [], glow: [] };
            } else {
                const unit = Blocks.buildUnit(p.block);
                glowTint = unit.glowColor || null;
                slots = {
                    main: unit.main.map(m => CM.copy(m))
                };
                for (const slot of Blocks.SLOTS) if (slot !== 'main' && unit[slot]) slots[slot] = unit[slot].map(m => CM.copy(m));
                for (const [name, group] of Object.entries(Blocks.FUSED)) {
                    const own = group.of.filter(slot => slots[slot] && slots[slot].length);
                    if (own.length < 2) continue;
                    const whole = CM.merge([].concat(...own.map(slot => slots[slot])));
                    whole.colors = new Float32Array(whole.positions.length);
                    let at = 0;
                    for (const slot of own) {
                        const c = Glb.hexColor(Blocks.FINISHES[slot].color);
                        for (const mesh of slots[slot]) for (let end = at + mesh.positions.length; at < end; at += 3) { whole.colors[at] = c[0]; whole.colors[at + 1] = c[1]; whole.colors[at + 2] = c[2]; }
                        delete slots[slot];
                    }
                    slots[name] = [whole];
                }
            }

            // First pass over slots: assign object-local UVs BEFORE world transform (so textures stay locked when moving/rotating!), then transform & compute bounds
            let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
            const preparedSlots = [];
            for (const slot of [...Blocks.SLOTS, ...Object.keys(Blocks.FUSED)]) {
                const list = slots[slot];
                if (!list || !list.length) continue;
                const merged = CM.merge(list);
                if (list.length === 1 && list[0].colors) merged.colors = Float32Array.from(list[0].colors);
                const rawJ = list.length === 1 ? list[0].joints : null;
                const rawW = list.length === 1 ? list[0].weights : null;
                if (slot === 'main') {
                    const uvMul = p.uvScale || 1;
                    const isScreenBlock = p.block === 'screen' || p.block === 'monitor_arm' || p.block === 'desktop_monitor' || p.block === 'crt_monitor';
                    if (p.material === 'custom' && p.customTex && p.customTex.b64) {
                        if (isScreenBlock) {
                            let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
                            for (let i = 0; i < merged.positions.length; i += 3) {
                                lx0 = Math.min(lx0, merged.positions[i]); lx1 = Math.max(lx1, merged.positions[i]);
                                ly0 = Math.min(ly0, merged.positions[i + 1]); ly1 = Math.max(ly1, merged.positions[i + 1]);
                            }
                            const lsx = Math.max(1e-4, lx1 - lx0), lsy = Math.max(1e-4, ly1 - ly0);
                            for (let i = 0; i < merged.positions.length / 3; i++) {
                                merged.uvs[i * 2] = ((merged.positions[i * 3] - lx0) / lsx) * uvMul;
                                merged.uvs[i * 2 + 1] = (1 - (merged.positions[i * 3 + 1] - ly0) / lsy) * uvMul;
                            }
                        } else if (p.block !== 'glb' && p.block !== 'ai3d') {
                            applyLocalUv(merged, p.scale, 0.72 * uvMul);
                        } else if (Math.abs(uvMul - 1) > 1e-3 && merged.uvs) {
                            for (let i = 0; i < merged.uvs.length; i++) merged.uvs[i] *= uvMul;
                        }
                    } else if (['titanium', 'hex', 'aircraft', 'camo', 'brick', 'industrial', 'concrete', 'rubber', 'wood', 'stone'].includes(p.material)) {
                        applyLocalUv(merged, p.scale, 0.72 * uvMul);
                    } else if (p.material === 'screen') {
                        let lx0 = Infinity, lx1 = -Infinity, ly0 = Infinity, ly1 = -Infinity;
                        for (let i = 0; i < merged.positions.length; i += 3) {
                            lx0 = Math.min(lx0, merged.positions[i]); lx1 = Math.max(lx1, merged.positions[i]);
                            ly0 = Math.min(ly0, merged.positions[i + 1]); ly1 = Math.max(ly1, merged.positions[i + 1]);
                        }
                        const lsx = Math.max(1e-4, lx1 - lx0), lsy = Math.max(1e-4, ly1 - ly0);
                        for (let i = 0; i < merged.positions.length / 3; i++) {
                            merged.uvs[i * 2] = (merged.positions[i * 3] - lx0) / lsx;
                            merged.uvs[i * 2 + 1] = 1 - (merged.positions[i * 3 + 1] - ly0) / lsy;
                        }
                    }
                }
                CM.transform(merged, xf.point, xf.normal);
                for (let i = 0; i < merged.positions.length; i += 3) {
                    minX = Math.min(minX, merged.positions[i]); maxX = Math.max(maxX, merged.positions[i]);
                    minY = Math.min(minY, merged.positions[i + 1]); maxY = Math.max(maxY, merged.positions[i + 1]);
                    minZ = Math.min(minZ, merged.positions[i + 2]); maxZ = Math.max(maxZ, merged.positions[i + 2]);
                }
                preparedSlots.push({ slot, merged, rawJ, rawW });
            }

            const center = Number.isFinite(minX) ? [(minX + maxX) * 0.5, (minY + maxY) * 0.5, (minZ + maxZ) * 0.5] : p.pos.slice();
            const bonePair = isRigSelf ? { primary: 0, mirror: 0 } : resolvePartBones(p, center, xf);

            for (const { slot, merged, rawJ, rawW } of preparedSlots) {
                const meshList = skinAndMirrorList(merged, rawJ, rawW, bonePair);
                const firstMesh = meshList[0].mesh;

                // Material resolution per slot
                let matProps;
                if (slot === 'main') {
                    if (p.material === 'custom' && p.customTex && p.customTex.b64) {
                        const texKey = `cust-${p.id}-albedo.png`;
                        textures[texKey] = { mime: p.customTex.mime, b64: p.customTex.b64, repeat: true };
                        matProps = {
                            texture: texKey,
                            roughness: p.roughness,
                            metalness: p.metalness,
                            opacity: p.opacity,
                            doubleSided: p.opacity < 1
                        };
                        if (p.customNormal && p.customNormal.b64) {
                            const normKey = `cust-${p.id}-normal.png`;
                            textures[normKey] = { mime: p.customNormal.mime, b64: p.customNormal.b64, repeat: true };
                            matProps.normalTexture = normKey;
                            matProps.normalScale = 0.85;
                        }
                        if (p.emissive > 0.01) {
                            matProps.emissive = '#ffffff';
                            matProps.emissiveTexture = texKey;
                            matProps.emissiveIntensity = p.emissive;
                        }
                    } else if (firstMesh.colors && (p.block === 'glb' || p.block === 'ai3d') && p.material === 'smooth') {
                        matProps = { roughness: p.roughness, metalness: p.metalness, opacity: p.opacity, doubleSided: p.opacity < 1 };
                    } else if (['titanium', 'hex', 'aircraft', 'camo', 'brick', 'industrial', 'concrete', 'rubber', 'wood', 'stone'].includes(p.material)) {
                        const maps = getSurfaceMaps(p.material, p.color, p.trim, p.wear);
                        matProps = {
                            texture: maps.albedo.name, normalTexture: maps.normal.name, normalScale: p.material === 'rubber' || p.material === 'stone' ? 0.95 : 0.85,
                            metallicRoughnessTexture: maps.surface.name, roughness: 1, metalness: 1,
                            opacity: p.opacity, doubleSided: p.opacity < 1
                        };
                    } else if (p.material === 'screen') {
                        const scr = getScreenTex(p.color, p.trim);
                        matProps = { texture: scr.name, roughness: 0.22, metalness: 0.08, emissive: '#ffffff', emissiveTexture: scr.name, emissiveIntensity: Math.max(0.4, p.emissive || 1.3) };
                    } else if (p.material === 'glow') {
                        matProps = { color: p.color, roughness: 0.2, metalness: 0.1, emissive: p.color, emissiveIntensity: Math.max(0.5, p.emissive || 1.8), opacity: p.opacity, doubleSided: p.opacity < 1 };
                    } else if (p.material === 'glass') {
                        matProps = { color: p.color, roughness: 0.10, metalness: 0.22, opacity: Math.min(0.88, p.opacity), doubleSided: true };
                    } else if (p.material === 'chrome') {
                        matProps = { color: p.color, roughness: 0.15, metalness: 0.94, opacity: p.opacity };
                    } else if (p.material === 'gloss') {
                        matProps = { color: p.color, roughness: p.roughness, metalness: p.metalness, clearcoat: 0.06, clearcoatRoughness: 0.06, opacity: p.opacity, doubleSided: p.opacity < 1 };
                    } else if (p.material === 'rubber') {
                        matProps = { color: p.color, roughness: 0.90, metalness: 0.04, opacity: p.opacity };
                    } else {
                        matProps = { color: p.color, roughness: p.roughness, metalness: p.metalness, opacity: p.opacity, doubleSided: p.opacity < 1 };
                    }
                    if (p.emissive > 0.01 && !matProps.emissive) {
                        matProps.emissive = p.color;
                        matProps.emissiveIntensity = p.emissive;
                    }
                } else if (slot === 'trim') {
                    const isOrganic = p.material === 'wood' || p.material === 'stone' || p.material === 'smooth' || p.material === 'concrete';
                    matProps = {
                        color: p.trim,
                        roughness: isOrganic ? clamp(0.58 + p.wear * 0.25, 0.35, 0.92) : clamp(0.36 + p.wear * 0.30, 0.20, 0.88),
                        metalness: isOrganic ? 0.14 : 0.44
                    };
                } else if (Blocks.FUSED[slot]) {
                    matProps = { roughness: Blocks.FUSED[slot].roughness, metalness: Blocks.FUSED[slot].metalness };
                } else if (Blocks.FINISHES[slot]) {
                    matProps = Object.assign({}, Blocks.FINISHES[slot]);
                } else if (slot === 'glass') {
                    matProps = { color: p.color, roughness: 0.12, metalness: 0.18, opacity: Math.min(0.72, p.opacity), doubleSided: true };
                } else {
                    const gc = p.material === 'glow' ? p.color : (glowTint || '#48f0ff');
                    matProps = { color: gc, roughness: 0.22, metalness: 0.08, emissive: gc, emissiveIntensity: Math.max(1.05, p.emissive || 1.35) };
                }

                for (const entry of meshList) {
                    compiledParts.push(Object.assign(entry.mesh, matProps, { name: `${p.name} (${slot})`, partId: p.id, partSide: entry.side, slot }));
                }
            }

            if (Number.isFinite(minX)) {
                partBounds[p.id] = { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
            }
        }

        // Ground on export (keeping skeleton heads, root local translations, root anim tracks, and IBMs 100% locked!)
        let low = Infinity, high = -Infinity;
        for (const pt of compiledParts) {
            for (let i = 1; i < pt.positions.length; i += 3) {
                if (pt.positions[i] < low) low = pt.positions[i];
                if (pt.positions[i] > high) high = pt.positions[i];
            }
        }
        if (opt.ground && Number.isFinite(low) && Math.abs(low) > 1e-6) {
            const dy = -low;
            for (const pt of compiledParts) for (let i = 1; i < pt.positions.length; i += 3) pt.positions[i] += dy;
            const shiftInv = matFromTRS([0, -dy, 0], [0, 0, 0, 1], [1, 1, 1]);
            const rootIndices = new Set();
            for (let j = 0; j < bones.length; j++) {
                const b = bones[j];
                b.head = [b.head[0], b.head[1] + dy, b.head[2]];
                if (b.parent < 0) {
                    rootIndices.add(j);
                    if (b.localTranslation) b.localTranslation = [b.localTranslation[0], b.localTranslation[1] + dy, b.localTranslation[2]];
                }
                if (b.ibm) b.ibm = matMul(b.ibm, shiftInv);
            }
            for (const cl of clips) {
                for (const tr of cl.tracks || []) {
                    if (tr.path === 'translation' && rootIndices.has(tr.bone)) {
                        for (let i = 1; i < tr.values.length; i += 3) tr.values[i] += dy;
                    }
                }
            }
            high += dy;
            low = 0;
        }

        // Bake procedural RPG pose clips (augmenting imported character clips, OR generating the full 10-pose RPG suite for custom assemblies!)
        const bodyH = Number.isFinite(high) && Number.isFinite(low) ? Math.max(0.4, high - Math.min(0, low)) : 1.5;
        const isAttackName = n => /attack|fire|shoot|cast|skill|strike|slash|punch|swing|thrust/i.test(String(n || ''));
        if (clips.length) {
            if (motionBones.length) {
                const hasRecoil = motionBones.some(mb => mb.motion === 'recoil');
                let anyAttackClip = false;
                for (const cl of clips) {
                    let dur = 2.0;
                    for (const tr of cl.tracks || []) {
                        if (tr.times && tr.times.length) dur = Math.max(dur, tr.times[tr.times.length - 1]);
                    }
                    const isAtk = isAttackName(cl.name);
                    if (isAtk) anyAttackClip = true;
                    const poseKey = /run|dash|sprint/i.test(cl.name) ? 'run'
                        : /walk/i.test(cl.name) ? 'walk'
                        : isAtk ? 'attack'
                        : /guard|defend|block/i.test(cl.name) ? 'guard'
                        : /jump|leap/i.test(cl.name) ? 'jump'
                        : /dead|death|down|ko|sleep/i.test(cl.name) ? 'down'
                        : 'idle';
                    const speedScale = poseKey === 'run' ? 2.0 : poseKey === 'walk' ? 1.4 : 1.0;
                    for (const mb of motionBones) {
                        if (mb.motion === 'recoil' && !isAtk) continue;
                        cl.tracks.push(...buildMotionTracks(mb, dur, speedScale, poseKey));
                    }
                }
                if (hasRecoil && !anyAttackClip) {
                    const tracks = [];
                    for (const mb of motionBones) tracks.push(...buildMotionTracks(mb, 0.85, 1.0, 'attack'));
                    clips.push({ name: 'Attack', tracks });
                }
            }
        } else if (compiledParts.length) {
            const rootBaseT = (bones[0] && bones[0].localTranslation) ? bones[0].localTranslation : (bones[0] ? bones[0].head : [0, 0, 0]);
            if (r.rootMotion !== false) {
                for (const sp of ASSEMBLY_POSES) {
                    const tracks = buildRootPoseTracks(sp.id, sp.dur, bodyH, rootBaseT);
                    const speedScale = sp.id === 'run' ? 2.4 : sp.id === 'walk' ? 1.5 : sp.id === 'cast' ? 1.8 : sp.id === 'attack' ? 1.4 : 1.0;
                    for (const mb of motionBones) {
                        if (mb.motion === 'recoil' && sp.id !== 'attack') continue;
                        tracks.push(...buildMotionTracks(mb, sp.dur, speedScale, sp.id));
                    }
                    clips.push({ name: sp.name, tracks });
                }
            } else if (motionBones.length) {
                for (const sp of ASSEMBLY_POSES) {
                    const tracks = [];
                    const speedScale = sp.id === 'run' ? 2.4 : sp.id === 'walk' ? 1.5 : sp.id === 'cast' ? 1.8 : sp.id === 'attack' ? 1.4 : 1.0;
                    for (const mb of motionBones) {
                        if (mb.motion === 'recoil' && sp.id !== 'attack') continue;
                        tracks.push(...buildMotionTracks(mb, sp.dur, speedScale, sp.id));
                    }
                    if (tracks.length) clips.push({ name: sp.name, tracks });
                }
            }
        }

        return {
            kind: 'assembly',
            recipe: r,
            parts: compiledParts,
            textures,
            partBounds,
            triangles: compiledParts.reduce((n, p) => n + p.index.length / 3, 0),
            bones,
            baseBoneCount,
            clips,
            hasRig,
            rigOwnerId: rigOwner ? rigOwner.id : null,
            hasMotion: motionBones.length > 0,
            resolvedBones,
            height: Number.isFinite(high) && Number.isFinite(low) ? Math.max(0.2, high - Math.min(0, low)) : 1
        };
    }

    async function toGlb(result, name, encode) {
        const images = {};
        for (const [key, tex] of Object.entries(result.textures || {})) if (tex) images[key] = await encode(tex);
        const parts = result.parts.map(p => {
            const out = Object.assign({}, p);
            if (out.texture && !images[out.texture]) delete out.texture;
            if (out.normalTexture && !images[out.normalTexture]) delete out.normalTexture;
            if (out.metallicRoughnessTexture && !images[out.metallicRoughnessTexture]) delete out.metallicRoughnessTexture;
            if (out.emissiveTexture && !images[out.emissiveTexture]) delete out.emissiveTexture;
            if (!out.texture && !out.colors && !out.color) out.color = '#bbbbbb';
            return out;
        });
        return Glb.toGlb({ parts, bones: result.bones }, { name, clips: result.clips || [], images });
    }

    function sidecar(result) {
        let minX = Infinity, maxX = -Infinity, minY = Infinity, minZ = Infinity, maxZ = -Infinity;
        for (const p of result.parts) {
            for (let i = 0; i < p.positions.length; i += 3) {
                minX = Math.min(minX, p.positions[i]); maxX = Math.max(maxX, p.positions[i]);
                minY = Math.min(minY, p.positions[i + 1]);
                minZ = Math.min(minZ, p.positions[i + 2]); maxZ = Math.max(maxZ, p.positions[i + 2]);
            }
        }
        const r4 = v => Math.round(v * 10000) / 10000;
        return {
            transform: {
                offset: Number.isFinite(minX) ? [r4((minX + maxX) * 0.5), r4(minY), r4((minZ + maxZ) * 0.5)] : [0, 0, 0]
            }
        };
    }

    const api = { MOTION_MODES, ASSEMBLY_POSES, newPart, normalizePart, normalize, fromTemplate, importGlbBytes, build, toGlb, sidecar, findMirrorBone, getDescendants, orderHierarchy, reparentAndReorder, rotatePointAndEuler };
    root.RRAssemblyModel = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
