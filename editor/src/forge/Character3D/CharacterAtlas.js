/**
 * RRCharacterAtlas - one painted texture for a whole outfit.
 *
 * A laid garment piece (RRCharacterOutfit.lay) is split into charts, one per
 * body chain it covers (trunk, each arm and leg, the skirt). A chart lies
 * flat by the chain's own measure: around the chain (its angle, times the
 * chain's radius) by along it (its position, times the chain's step), both
 * in meters, so every chart has the same texel size. The charts of every
 * piece are packed into one picture, and each texel is painted from where
 * it lies on the body: a stripe is a height on the trunk, a ring of mail a
 * few millimeters of chart, a trim a distance from the cut line. Pieces of
 * one finish are merged into one part, all sharing the picture.
 *
 * The weave itself is not painted: a millimeter-a-texel picture cannot hold
 * it (it shimmered as moiré). Each part carries a second set of coordinates,
 * its chart's meters over its cloth's tile (RRCharacterFabric), and the
 * tile's relief, roughness and occlusion on them; the picture keeps the
 * colors, prints, trims and wear. Trims and hems are measured per texel from
 * the smoothed cut edge, and prints that run round the trunk by the height
 * of the cloth as laid, so neither steps nor waves with the mesh.
 *
 * The picture depends on the outfit only (as laid on the body it was first
 * made for), never on later changes to the body's shape: the builder keeps
 * it while sliders move.
 */
(function(root) {
    'use strict';

    const Outfit = root.RRCharacterOutfit || (typeof require === 'function' ? require('./CharacterOutfit.js') : null);
    const Fabric = root.RRCharacterFabric || (typeof require === 'function' ? require('./CharacterFabric.js') : null);
    // Wear and damage (RRCharacterWear; optional): grime, fading, stains and holes painted over a worn piece.
    const Wear = root.RRCharacterWear || (typeof require === 'function' ? require('./CharacterWear.js') : null);
    const Marks=root.RRCharacterMarks||(typeof require==='function'?require('./CharacterMarks.js'):null);
    const TAU = Math.PI * 2;
    const SRGB_N = 4095, SRGB_LUT = Uint8Array.from({ length: SRGB_N + 1 }, (_, i) => {
        const c = i / SRGB_N;
        return Math.round((c <= 0.0031308 ? c * 12.92 : 1.055 * Math.pow(c, 1 / 2.4) - 0.055) * 255);
    });
    const toByte = c => c <= 0 ? 0 : c >= 1 ? 255 : SRGB_LUT[(c * SRGB_N + 0.5) | 0];
    const fract = x => x - Math.floor(x);
    const smoothstep = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
    const hash = (x, y) => fract(Math.sin(x * 127.1 + y * 311.7) * 43758.5453);
    /**
     * hash at a whole-numbered lattice point, remembered (neighbouring texels read the same corners; the sine was a
     * large share of an outfit's picture). A slot is used only for the very same point: every value is hash's own.
     */
    const LATTICE = 1 << 14, latticeKeys = new Float64Array(LATTICE * 2).fill(NaN), latticeValues = new Float64Array(LATTICE);
    function lattice(x, y) {
        const i = (Math.imul(x | 0, 73856093) ^ Math.imul(y | 0, 19349663)) & (LATTICE - 1), k = i * 2;
        if (latticeKeys[k] === x && latticeKeys[k + 1] === y) return latticeValues[i];
        const h = hash(x, y);
        latticeKeys[k] = x; latticeKeys[k + 1] = y; latticeValues[i] = h;
        return h;
    }
    function noise(x, y) {
        const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy;
        const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
        const a = lattice(ix, iy), b = lattice(ix + 1, iy), c = lattice(ix, iy + 1), d = lattice(ix + 1, iy + 1);
        return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
    }
    /**
     * How much of a texel `w` wide (in the pattern's own cycles) at `x` lies
     * where fract(x) < duty: a stripe's edge filtered over the texel, never
     * a stair of whole texels.
     */
    function pulse(x, duty, w) {
        if (!(w > 1e-4)) return fract(x) < duty ? 1 : 0;
        if (w >= 1) return duty;
        const F = t => Math.floor(t) * duty + Math.min(fract(t), duty);
        return (F(x + w / 2) - F(x - w / 2)) / w;
    }
    /** A line `half` either side of d = 0, its edges filtered over `w`. */
    const line = (d, half, w) => 1 - smoothstep(half - w / 2, half + w / 2, Math.abs(d));

    /** Where a piece vertex lies on the average body (its rest position). */
    function restOf(an, vert) {
        if (vert.w) {
            const out = [0, 0, 0];
            for (const [v, w] of vert.w) for (let k = 0; k < 3; k++) out[k] += an.rest[v * 3 + k] * w;
            return out;
        }
        const { a, b, t } = vert;
        return [0, 1, 2].map(k => an.rest[a * 3 + k] * (1 - t) + an.rest[b * 3 + k] * t);
    }

    /**
     * Distance to the finished cut edge, indexed in spatial cells. A laid
     * piece uses its actual cloth positions; the legacy helper uses rest
     * positions. Optional local edge candidates prevent a nearby overlapping
     * panel from stamping its trim through the cloth.
     */
    const edgeFields = new WeakMap();
    function edgeField(an, piece, reach, laid = null) {
        if (!piece || !piece.border || !piece.border.length || !piece.verts) return null;
        const border=laid?.internalHem?piece.border.filter(([a,b])=>!laid.internalHem[a]&&!laid.internalHem[b]):piece.border;
        if(!border.length)return null;
        const owner = laid || piece;
        let byReach = edgeFields.get(owner);
        if (!byReach) edgeFields.set(owner, byReach = new Map());
        const key = Math.round(reach * 1000);
        if (byReach.has(key)) return byReach.get(key);
        const n = piece.verts.length, pts = new Float32Array(n * 3);
        if(laid)pts.set(laid.positions.subarray(0,n*3));
        else piece.verts.forEach((vert, i) => pts.set(restOf(an, vert), i * 3));
        // As RRCharacterOutfit eases a cut edge: each vertex between its two neighbors along the edge, eight times.
        const near = new Map();
        for (const [a, b] of border) {
            if (!near.has(a)) near.set(a, []);
            if (!near.has(b)) near.set(b, []);
            near.get(a).push(b); near.get(b).push(a);
        }
        const list = [...near.entries()].filter(([, q]) => q.length === 2);
        for (let pass = 0; pass < (laid ? 0 : 8); pass++) {
            const next = list.map(([v, [a, b]]) => [0, 1, 2].map(k => 0.5 * pts[v * 3 + k] + 0.25 * (pts[a * 3 + k] + pts[b * 3 + k])));
            list.forEach(([v], i) => pts.set(next[i], v * 3));
        }
        const segs = new Float32Array(border.length * 6), cell = Math.max(0.01, reach), invCell = 1 / cell, grid = new Map();
        const keyOf = (x, y, z) => ((x + 1024) * 2048 + (y + 1024)) * 2048 + (z + 1024);
        border.forEach(([a, b], s) => {
            for (let k = 0; k < 3; k++) { segs[s * 6 + k] = pts[a * 3 + k]; segs[s * 6 + 3 + k] = pts[b * 3 + k]; }
            const lo0 = Math.floor((Math.min(pts[a * 3], pts[b * 3]) - reach) * invCell);
            const lo1 = Math.floor((Math.min(pts[a * 3 + 1], pts[b * 3 + 1]) - reach) * invCell);
            const lo2 = Math.floor((Math.min(pts[a * 3 + 2], pts[b * 3 + 2]) - reach) * invCell);
            const hi0 = Math.floor((Math.max(pts[a * 3], pts[b * 3]) + reach) * invCell);
            const hi1 = Math.floor((Math.max(pts[a * 3 + 1], pts[b * 3 + 1]) + reach) * invCell);
            const hi2 = Math.floor((Math.max(pts[a * 3 + 2], pts[b * 3 + 2]) + reach) * invCell);
            for (let x = lo0; x <= hi0; x++) for (let y = lo1; y <= hi1; y++) for (let z = lo2; z <= hi2; z++) {
                const k = keyOf(x, y, z);
                let at = grid.get(k);
                if (!at) grid.set(k, at = []);
                at.push(s);
            }
        });
        const borderAt = new Map();
        border.forEach(([a,b],id)=>{for(const v of [a,b]){if(!borderAt.has(v))borderAt.set(v,[]);borderAt.get(v).push(id);}});
        // A continuous thread phase along each physical border, independent of
        // texture charts and face order. Fit a whole number of stitches to a loop.
        const phase=new Float64Array(border.length),advance=new Float64Array(border.length),perimeter=new Float64Array(border.length),seen=new Set();
        const distance=(a,b)=>Math.hypot(...[0,1,2].map(k=>pts[a*3+k]-pts[b*3+k]));
        const starts=[...borderAt.keys()].sort((a,b)=>(borderAt.get(a).length===1?0:1)-(borderAt.get(b).length===1?0:1));
        for(const start of starts){
            let at=start,total=0;const run=[];
            for(;;){const id=borderAt.get(at)?.find(i=>!seen.has(i));if(id===undefined)break;seen.add(id);
                const [a,b]=border[id],forward=a===at,to=forward?b:a,L=distance(at,to);
                run.push({id,forward,total,L});total+=L;at=to;if(at===start)break;}
            const factor=at===start&&total>.003?Math.max(1,Math.round(total/.003))*.003/total:1;
            for(const q of run){phase[q.id]=(q.total+(q.forward?0:q.L))*factor;advance[q.id]=(q.forward?1:-1)*q.L*factor;perimeter[q.id]=total*factor;}
        }
        // For every vertex within four steps of a border vertex, the borders met there (`forTriangle`).
        let nearBorders=null;
        const bordersNear=()=>{
            const near=new Map();
            for(const [u,ids] of borderAt){
                const seen=new Set([u]);let front=[u];
                for(let pass=0;pass<5&&front.length;pass++){
                    const next=[];
                    for(const v of front){
                        let list=near.get(v);if(!list)near.set(v,list=new Set());for(const id of ids)list.add(id);
                        for(const q of piece.neighbors[v]||[])if(!seen.has(q)){seen.add(q);next.push(q);}
                    }
                    front=next;
                }
            }
            return near;
        };
        const EMPTY_CANDIDATES = new Set();
        const field = {
            reach,
            forTriangle(v0, v1, v2) {
                const near = nearBorders || (nearBorders = bordersNear());
                if (Array.isArray(v0)) {
                    const candidates = new Set();
                    for (let i = 0; i < v0.length; i++) {
                        const list = near.get(v0[i]);
                        if (list) for (const id of list) candidates.add(id);
                    }
                    return candidates.size ? candidates : EMPTY_CANDIDATES;
                }
                const l0 = near.get(v0), l1 = near.get(v1), l2 = near.get(v2);
                if (!l0 && !l1 && !l2) return EMPTY_CANDIDATES;
                const candidates = new Set();
                if (l0) for (const id of l0) candidates.add(id);
                if (l1) for (const id of l1) candidates.add(id);
                if (l2) for (const id of l2) candidates.add(id);
                return candidates.size ? candidates : EMPTY_CANDIDATES;
            },
            forTriangleOrNull(v0, v1, v2) {
                // Returns null when no border is within 4 steps (majority of interior cloth faces) so callers skip edge.at().
                const near = nearBorders || (nearBorders = bordersNear());
                const l0 = near.get(v0), l1 = v1 !== undefined ? near.get(v1) : null, l2 = v2 !== undefined ? near.get(v2) : null;
                if (!l0 && !l1 && !l2) return null;
                const candidates = new Set();
                if (l0) for (const id of l0) candidates.add(id);
                if (l1) for (const id of l1) candidates.add(id);
                if (l2) for (const id of l2) candidates.add(id);
                return candidates.size ? candidates : null;
            },
            at(p, candidates, detail=null) {
                if (candidates && candidates.size === 0) return Infinity;
                const px = p[0], py = p[1], pz = p[2];
                const list = grid.get(keyOf(Math.floor(px * invCell), Math.floor(py * invCell), Math.floor(pz * invCell)));
                if (!list) return Infinity;
                let best = Infinity, along = 0, loopLength = 0;
                for (let li = 0; li < list.length; li++) {
                    const s = list[li];
                    if (candidates && !candidates.has(s)) continue;
                    const o = s * 6, ax = segs[o], ay = segs[o + 1], az = segs[o + 2];
                    const bx = segs[o + 3] - ax, by = segs[o + 4] - ay, bz = segs[o + 5] - az;
                    const l2 = bx * bx + by * by + bz * bz || 1e-12;
                    let t = ((px - ax) * bx + (py - ay) * by + (pz - az) * bz) / l2;
                    if (t < 0) t = 0; else if (t > 1) t = 1;
                    const dx = px - ax - bx * t, dy = py - ay - by * t, dz = pz - az - bz * t, d = dx * dx + dy * dy + dz * dz;
                    if (d < best) { best = d; along = phase[s] + advance[s] * t; loopLength = perimeter[s]; }
                }
                if (detail) { detail.edgeAlong = along; detail.edgeLoopLength = loopLength; }
                const d = Math.sqrt(best);
                return d <= reach ? d : Infinity;
            }
        };
        byReach.set(key, field);
        return field;
    }

    /** The values of one piece vertex on chain `fam`: its position along it and angle about it. */
    function chainValue(an, laid, i, fam) {
        // A rim vertex (the edge folded under) shows the cloth a little way in from the edge, so the fold carries
        // the weave and the color rather than one line of texels drawn out.
        if (laid.rimStart != null && i >= laid.rimStart && laid.piece.onBorder) {
            const o = laid.origin[i], inner = laid.piece.neighbors[o].filter(q => !laid.piece.onBorder[q]);
            const own = chainValue(an, laid, o, fam);
            if (!inner.length) return own;
            const vals = inner.map(q => chainValue(an, laid, q, fam));
            const mean = k => vals.reduce((sum, x) => sum + x[k], 0) / vals.length;
            const w = 0.6, ang = vals.map(x => (x.ang - own.ang > Math.PI ? x.ang - TAU : own.ang - x.ang > Math.PI ? x.ang + TAU : x.ang)).reduce((p, q) => p + q, 0) / vals.length;
            return { s: own.s * (1 - w) + mean('s') * w, ang: own.ang * (1 - w) + ang * w, u: own.u * (1 - w) + mean('u') * w, rest: own.rest.map((x, k) => x * (1 - w) + vals.reduce((sum, v) => sum + v.rest[k], 0) / vals.length * w) };
        }
        const vert = laid.piece.verts[laid.origin[i]];
        // A vertex added where the cloth is refined for its folds lies between up to three pack vertices.
        if (vert.w) {
            const g0 = an.angle[vert.w[0][0] * 5 + fam], out = { s: 0, ang: 0, u: 0, rest: [0, 0, 0] };
            for (const [v, w] of vert.w) {
                let g = an.angle[v * 5 + fam];
                if (g - g0 > Math.PI) g -= TAU; else if (g0 - g > Math.PI) g += TAU;
                out.s += an.s[v * 5 + fam] * w; out.ang += g * w; out.u += an.skirtU[v] * w;
                for (let k = 0; k < 3; k++) out.rest[k] += an.rest[v * 3 + k] * w;
            }
            return out;
        }
        const { a, b, t } = vert;
        let ga = an.angle[a * 5 + fam], gb = an.angle[b * 5 + fam];
        if (gb - ga > Math.PI) gb -= TAU; else if (ga - gb > Math.PI) gb += TAU;
        return {
            s: an.s[a * 5 + fam] * (1 - t) + an.s[b * 5 + fam] * t,
            ang: ga * (1 - t) + gb * t,
            u: an.skirtU[a] * (1 - t) + an.skirtU[b] * t,
            rest: [0, 1, 2].map(k => an.rest[a * 3 + k] * (1 - t) + an.rest[b * 3 + k] * t)
        };
    }

    /**
     * A piece vertex's height on the average body as the cloth lies there: its
     * rest height moved as far as the laying moved it off the body point under
     * it (lift, drape, layers over layers). A print that runs round the trunk
     * by height follows the finished cloth, not the bumps of the surface under
     * it, so its stripes stay level.
     */
    function laidHeight(laid, v, restY) {
        const o = laid.rimStart == null || v < laid.rimStart || !laid.origin ? v : laid.origin[v];
        const P = laid.positions, B = laid.base;
        if (!B || o * 3 + 1 >= B.length || o * 3 + 1 >= P.length) return restY;
        const moved = P[o * 3 + 1] - B[o * 3 + 1];
        return Number.isFinite(moved) && Math.abs(moved) < 0.25 ? restY + moved : restY;
    }

    /**
     * Charts of one laid piece: triangles grouped by the chain most of their
     * corners belong to, each corner given flat chart coordinates in meters.
     */
    function charts(an, laid, skirt, planar = false) {
        const byKey = new Map();
        const I = laid.index, hemUV = new Map(), loops = new Map();
        // The turned hem doubles back beneath the fabric. Projecting it into
        // the outer panel's chart painted dark, triangular facing patches onto
        // the visible cloth. Unwrap each perimeter as its own narrow strip.
        if(laid.hem?.rows?.size){
            const next=new Map(laid.piece.border),seen=new Set();let loop=0;
            for(const [start]of laid.piece.border){
                if(seen.has(start))continue;let at=start,u=0;
                while(!seen.has(at)&&next.has(at)){
                    seen.add(at);const ids=laid.hem.rows.get(at)||[at],R=laid.hem.turn+1,T=laid.hem.thickness||.002,F=laid.hem.facing||0;
                    ids.forEach((v,row)=>hemUV.set(v,{loop,u,v:Math.min(row,R)/R*T*Math.PI/2+(row>R?F:0)}));
                    const to=next.get(at);u+=Math.hypot(...[0,1,2].map(k=>laid.positions[to*3+k]-laid.positions[at*3+k]));at=to;
                }
                loops.set(loop++,u);
            }
        }
        const P = laid.positions, F = laid.field, V = laid.vals, E = laid.edge, O = laid.origin, IT = laid.internalTrim;
        const nv = P.length / 3, rimStart = laid.rimStart;
        const hasHem = hemUV.size > 0;
        // Cache per-(vertex, fam) chainValue and per-vertex surface position: each vertex is shared by ~6 triangles.
        const cvCache = [new Array(nv), new Array(nv), new Array(nv), new Array(nv), new Array(nv)];
        const surfCache = new Array(nv);
        const getCV = (v, f) => {
            const row = cvCache[f];
            let val = row[v];
            if (!val) {
                val = chainValue(an, laid, v, f);
                if (f === 0 && Number.isFinite(F[v].spineAng)) val.ang = F[v].spineAng;
                row[v] = val;
            }
            return val;
        };
        const getSurf = v => {
            let s = surfCache[v];
            if (!s) { const o = v * 3; surfCache[v] = s = [P[o], P[o + 1], P[o + 2]]; }
            return s;
        };
        const armLX = Math.abs(an.chains.armL[1][0]) * 0.98, armRX = Math.abs(an.chains.armR[1][0]) * 0.98;
        const projKeys = ['0:-1', '0:1', '1:-1', '1:1', '2:-1', '2:1'];
        for (let t = 0; t < I.length; t += 3) {
            const v0 = I[t], v1 = I[t + 1], v2 = I[t + 2];
            let fam;
            if (skirt) fam = 5;
            else {
                const f0 = F[v0].fam, f1 = F[v1].fam, f2 = F[v2].fam;
                if (f0 === f1 || f0 === f2) fam = f0;
                else if (f1 === f2) fam = f1;
                else fam = f0 < f1 ? (f0 < f2 ? f0 : f2) : (f1 < f2 ? f1 : f2);
                if (fam === 1 || fam === 2) {
                    const x = (getCV(v0, 0).rest[0] + getCV(v1, 0).rest[0] + getCV(v2, 0).rest[0]) / 3;
                    if (Math.abs(x) < (fam === 1 ? armLX : armRX)) fam = 0;
                }
            }
            const cfam = fam === 5 ? 0 : fam;
            const x0 = getCV(v0, cfam), x1 = getCV(v1, cfam), x2 = getCV(v2, cfam);
            let a0 = x0.ang, a1 = x1.ang, a2 = x2.ang;
            const minA = a0 < a1 ? (a0 < a2 ? a0 : a2) : (a1 < a2 ? a1 : a2);
            const maxA = a0 > a1 ? (a0 > a2 ? a0 : a2) : (a1 > a2 ? a1 : a2);
            if (maxA - minA > Math.PI) { if (a0 < 0) a0 += TAU; if (a1 < 0) a1 += TAU; if (a2 < 0) a2 += TAU; }
            const o0 = v0 * 3, o1 = v1 * 3, o2 = v2 * 3;
            const ux = P[o1] - P[o0], uy = P[o1 + 1] - P[o0 + 1], uz = P[o1 + 2] - P[o0 + 2];
            const vx = P[o2] - P[o0], vy = P[o2 + 1] - P[o0 + 1], vz = P[o2 + 2] - P[o0 + 2];
            const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const ax = nx < 0 ? -nx : nx, ay = ny < 0 ? -ny : ny, az = nz < 0 ? -nz : nz;
            const axis = ax >= ay && ax >= az ? 0 : ay >= az ? 1 : 2;
            const nVal = axis === 0 ? nx : axis === 1 ? ny : nz;
            const sign = nVal < 0 ? -1 : 1;
            let pKey = projKeys[axis * 2 + (sign > 0 ? 1 : 0)];
            const R = an.radius[fam] * (fam === 0 ? 1.35 : 1.15), U = an.unit[fam], su = an.unit[cfam];
            const edgeScale = fam === 5 ? an.unit[5] / 4 : U;
            const s0 = getSurf(v0), s1 = getSurf(v1), s2 = getSurf(v2);
            const makeCorner = (v, x, ang, surface) => {
                const sup = IT && IT[O[v]] ? 1 : 0;
                const val = V[v];
                return {
                    printU: ang * R, printV: (fam === 5 ? x.u : x.s) * U, trimSuppressed: sup, surface, v,
                    cu: (axis === 0 ? surface[2] : surface[0]) * sign, cv: axis === 1 ? surface[2] : surface[1],
                    s: x.s, ang, rest: x.rest, y: surface[1], val,
                    vm: sup ? 0.03 : E ? (val < 0 ? -0.001 : E[v]) : val * edgeScale,
                    fam: cfam, u: x.u, su, rad: R
                };
            };
            const q0 = makeCorner(v0, x0, a0, s0), q1 = makeCorner(v1, x1, a1, s1), q2 = makeCorner(v2, x2, a2, s2);
            const corners = [q0, q1, q2];
            if ((rimStart == null || (v0 < rimStart && v1 < rimStart && v2 < rimStart)) && V[v0] >= 0 && V[v1] >= 0 && V[v2] >= 0) corners.exact = true;
            let chartKey = fam + ':' + pKey;
            if (hasHem && (v0 >= rimStart || v1 >= rimStart || v2 >= rimStart)) {
                const h0 = hemUV.get(v0), h1 = hemUV.get(v1), h2 = hemUV.get(v2);
                if (h0 && h1 && h2) {
                    const length = loops.get(h0.loop), half = length * 0.5;
                    let u0 = h0.u, u1 = h1.u, u2 = h2.u;
                    const minU = u0 < u1 ? (u0 < u2 ? u0 : u2) : (u1 < u2 ? u1 : u2);
                    const maxU = u0 > u1 ? (u0 > u2 ? u0 : u2) : (u1 > u2 ? u1 : u2);
                    if (maxU - minU > half) { if (u0 < half) u0 += length; if (u1 < half) u1 += length; if (u2 < half) u2 += length; }
                    const mU = u0 < u1 ? (u0 < u2 ? u0 : u2) : (u1 < u2 ? u1 : u2);
                    const bucket = Math.floor(mU / 0.30), bOff = bucket * 0.30;
                    q0.cu = u0 - bOff; q0.cv = h0.v; q1.cu = u1 - bOff; q1.cv = h1.v; q2.cu = u2 - bOff; q2.cv = h2.v;
                    corners.exact = false; pKey = 'hem:' + h0.loop + ':' + bucket; chartKey = pKey;
                }
            }
            let chart = byKey.get(chartKey);
            if (!chart) byKey.set(chartKey, chart = { fam, projection: pKey, tris: [], min: [Infinity, Infinity], max: [-Infinity, -Infinity] });
            chart.tris.push(corners);
            const cmin = chart.min, cmax = chart.max;
            if (q0.cu < cmin[0]) cmin[0] = q0.cu; if (q0.cu > cmax[0]) cmax[0] = q0.cu;
            if (q1.cu < cmin[0]) cmin[0] = q1.cu; if (q1.cu > cmax[0]) cmax[0] = q1.cu;
            if (q2.cu < cmin[0]) cmin[0] = q2.cu; if (q2.cu > cmax[0]) cmax[0] = q2.cu;
            if (q0.cv < cmin[1]) cmin[1] = q0.cv; if (q0.cv > cmax[1]) cmax[1] = q0.cv;
            if (q1.cv < cmin[1]) cmin[1] = q1.cv; if (q1.cv > cmax[1]) cmax[1] = q1.cv;
            if (q2.cv < cmin[1]) cmin[1] = q2.cv; if (q2.cv > cmax[1]) cmax[1] = q2.cv;
        }
        const charts=[];
        for(const chart of byKey.values()){
            if(chart.projection?.startsWith('hem:')){charts.push(chart);continue;}
            // The same projection plane can occur at unrelated heights: an
            // upward-facing shoulder and a fold near the waist, for example.
            // Packing them together lets one panel repaint the other's texels.
            // Keep each edge-connected panel in its own rectangle.
            const nt = chart.tris.length, parent = new Int32Array(nt), edges = new Map();
            for (let i = 0; i < nt; i++) parent[i] = i;
            const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
            for (let i = 0; i < nt; i++) {
                const tri = chart.tris[i], v0 = tri[0].v, v1 = tri[1].v, v2 = tri[2].v;
                for (let k = 0; k < 3; k++) {
                    const a = k === 0 ? v0 : k === 1 ? v1 : v2;
                    const b = k === 0 ? v1 : k === 1 ? v2 : v0;
                    const ekey = a < b ? a * 1048576 + b : b * 1048576 + a;
                    const prev = edges.get(ekey);
                    if (prev !== undefined) { parent[find(i)] = find(prev); }
                    else edges.set(ekey, i);
                }
            }
            const panels = new Map();
            for (let i = 0; i < nt; i++) {
                const rootId = find(i);
                let list = panels.get(rootId);
                if (!list) panels.set(rootId, list = []);
                list.push(chart.tris[i]);
            }
            let panel = 0;
            for (const tris of panels.values()) {
                let min0 = Infinity, min1 = Infinity, max0 = -Infinity, max1 = -Infinity;
                for (let ti = 0, tl = tris.length; ti < tl; ti++) {
                    const tri = tris[ti];
                    for (let k = 0; k < 3; k++) {
                        const q = tri[k];
                        if (q.cu < min0) min0 = q.cu; if (q.cu > max0) max0 = q.cu;
                        if (q.cv < min1) min1 = q.cv; if (q.cv > max1) max1 = q.cv;
                    }
                }
                charts.push({ fam: chart.fam, projection: chart.projection + ':panel' + panel++, tris, min: [min0, min1], max: [max0, max1] });
            }
        }
        return charts;
    }

    /** Shelf packing at `scale` texels per meter, `pad` texels around each chart; false when it does not fit. */
    function pack(list, size, scale, pad) {
        const order = list.slice().sort((p, q) => (q.max[1] - q.min[1]) - (p.max[1] - p.min[1]));
        let x = 0, y = 0, rowH = 0;
        for (const c of order) {
            const w = Math.ceil((c.max[0] - c.min[0]) * scale) + pad * 2, h = Math.ceil((c.max[1] - c.min[1]) * scale) + pad * 2;
            if (w > size || h > size) return false;
            if (x + w > size) { x = 0; y += rowH; rowH = 0; }
            if (y + h > size) return false;
            c.at = [x + pad, y + pad];
            x += w; rowH = Math.max(rowH, h);
        }
        return true;
    }

    // ── prints ────────────────────────────────────────────────────────────
    const mixc = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    /** One cell of a staggered repeat (`size` meters), local coordinates -0.5..0.5 and a fixed random per cell. */
    function cell(p, size) {
        const y = p.cv / size, row = Math.floor(y), x = p.cu / size + (row & 1) * 0.5, col = Math.floor(x);
        return { x: fract(x) - 0.5, y: fract(y) - 0.5, r: hash(col * 1.7 + 0.3, row * 2.3 + 0.7), row, col };
    }

    /** A floral print: five-petaled flowers with their centers and two leaves, staggered, turned a little each. */
    function floral(p, scale, c1, c2, trim) {
        const k = cell(p, 0.048 / scale), turn = k.r * Math.PI * 2;
        const ox = (k.r - 0.5) * 0.12, oy = (hash(k.col, k.row) - 0.5) * 0.12;
        const x = k.x - ox, y = k.y - oy, r = Math.hypot(x, y), th = Math.atan2(y, x) + turn;
        const leafA = [x - 0.24, y + 0.2];
        const leaf = Math.hypot(leafA[0] * 1.9, leafA[1] * 0.9) < 0.14 || Math.hypot((x + 0.22) * 0.9, (y + 0.22) * 1.9) < 0.12;
        const petal = 0.16 + 0.16 * Math.abs(Math.cos(2.5 * th));
        if (r < 0.06) return mixc(trim, [0.9, 0.7, 0.2], 0.5);
        if (r < petal) return mixc(c2, [1, 1, 1], 0.25 * (1 - r / petal));
        if (r < petal + 0.018) return mixc(c2, c1, 0.6);
        if (leaf) return mixc(c1, [0.12, 0.3, 0.12], 0.55);
        return c1;
    }

    /** A paisley print: teardrops with a curled tip, outlined, ringed with dots, alternating their lean. */
    function paisley(p, scale, c1, c2, trim) {
        const k = cell(p, 0.065 / scale), lean = (k.row + k.col) & 1 ? 0.9 : -0.9;
        const cs = Math.cos(lean), sn = Math.sin(lean);
        const x = k.x * cs - k.y * sn, y = k.x * sn + k.y * cs + 0.06;
        const r = Math.hypot(x, y), th = Math.atan2(y, x);
        // The drop: round, drawn out into a curled point on one side.
        const reach = 0.21 * (1 + 1.1 * Math.max(0, Math.sin(th - 0.6)) ** 6);
        if (Math.abs(r - reach) < 0.018) return c2;
        if (r < reach) {
            if (Math.abs(r - reach * 0.6) < 0.012) return trim;
            if (r < reach * 0.25) return mixc(c2, trim, 0.5);
            return mixc(c1, c2, 0.2);
        }
        // Dots round the drop.
        const dot = Math.abs(r - reach - 0.05) < 0.016 && fract(th / (Math.PI * 2) * 14) < 0.35;
        return dot ? trim : c1;
    }

    /**
     * An emblem on the left breast: a shield with a star (or the project's
     * picture, `look.emblemPicture`, RGBA), its own color on its border.
     */
    function emblem(p, look, c1, c2, trim) {
        const R = p.rest;
        if (p.fam !== 0 || R[2] < 0.02) return c1;
        const dx = (R[0] - 0.085) / 0.034, dy = (R[1] - 1.255) / 0.04;
        const pic = look.emblemPicture;
        if (pic && pic.width) {
            if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return c1;
            const u = Math.min(pic.width - 1, Math.floor((dx + 1) / 2 * pic.width)), v = Math.min(pic.height - 1, Math.floor((1 - dy) / 2 * pic.height));
            const o = (v * pic.width + u) * 4, al = pic.data[o + 3] / 255;
            const lin = c => Math.pow(c / 255, 2.2);
            return mixc(c1, [lin(pic.data[o]), lin(pic.data[o + 1]), lin(pic.data[o + 2])], al);
        }
        // A shield: square shoulders, a pointed foot.
        const half = dy > -0.25 ? 1 : Math.max(0, (dy + 1) / 0.75);
        if (Math.abs(dx) > half || dy > 1 || dy < -1) return c1;
        const edge = Math.min(half - Math.abs(dx), 1 - dy, (dy + 1) * 0.75);
        if (edge < 0.12) return trim;
        // A five-pointed star in the middle.
        const sx = dx / 0.62, sy = (dy - 0.08) / 0.62, sr = Math.hypot(sx, sy), sa = Math.atan2(sx, sy);
        const star = 0.42 + 0.58 * (0.5 + 0.5 * Math.cos(sa * 5)) ** 3;
        if (sr < star * 0.95) return trim;
        return c2;
    }

    // ── painting ──────────────────────────────────────────────────────────
    // Sci-fi panels use the shared neutral surface, including at chart joins.
    // A different limb-chain coordinate on each side of a shoulder seam tears
    // a yoke or a luminous rail into unrelated patches.
    function printPosition(look,p){const f=look.printFrame;return f&&p.surface?p.surface.map((v,k)=>(v-f.offset[k])/f.scale):p.rest;}
    function lightMask(look, p) {
        if (!look.lightStyle || look.lightStyle === 'none' || !(look.lightIntensity > 0) || p.val < 0) return 0;
        // A garment's own light pattern (RRCharacterCyberwear.glowMask, set by RRCharacterWardrobe's look).
        if (look.glowMask) {p.printRest=printPosition(look,p);return look.glowMask(p);}
        const w = look.lightWidth || 1, R = printPosition(look,p), x = Math.abs(R[0]), y = R[1];
        const line = (d, width) => 1 - smoothstep(width * w * 0.45, width * w, Math.abs(d));
        // Integrate small indicators over the texel footprint. A short body's
        // badge must survive a 256-pixel thumbnail even between sample centers.
        const footprint=Math.max(.0005,(p.px||0)/(look.printFrame?.scale||1));
        const range=(v,a,b)=>Math.max(0,Math.min(v+footprint/2,b)-Math.max(v-footprint/2,a))/footprint;
        const front = R[2] > 0.035;
        const badge = p.fam === 0 && front ? range(R[0], 0.055, 0.092) * range(y, 1.278, 1.291) : 0;
        if (look.lightStyle === 'badge') return badge;
        if (p.fam === 0) {
            const rail = line(x - (0.118 - Math.max(0, 1.22 - y) * 0.18), 0.0028) * range(y, 1.115, 1.32);
            const back = R[2] < -0.035 ? line(x - 0.045, 0.0022) * range(y, 1.12, 1.32) : 0;
            const cross = look.lightStyle === 'circuits' && front ? line(y - 1.15, 0.002) * range(x, 0.04, 0.115) : 0;
            return Math.max(badge, front ? rail : 0, back, cross);
        }
        // Small cuff and thigh indicators, away from shoulder/chart junctions.
        const face = Math.max(0, Math.cos(p.ang));
        if (p.fam === 1 || p.fam === 2) return line(p.s - 2.72, 0.025) * smoothstep(0.55, 0.9, face);
        return range(p.s, 0.45, 1.55) * line(Math.abs(p.ang) - 1.18, 0.025);
    }

    function futuristic(look, colors, p) {
        const [main, panel, trim] = colors, R = printPosition(look,p), x = Math.abs(R[0]), y = R[1];
        const torso = p.fam === 0, arm = p.fam === 1 || p.fam === 2, front = R[2] > 0.035;
        const band = (d, width, aa = Math.max(0.0012,(p.px||0)*.9)) => 1 - smoothstep(width - aa, width + aa, Math.abs(d));
        const range = (v, a, b) => smoothstep(a, a + 0.003, v) * (1 - smoothstep(b - 0.003, b, v));
        let color = main;
        const paint = (c, amount) => { if (amount > 0) color = mixc(color, c, Math.min(1, amount)); };
        if (look.pattern === 'officer') {
            // One integrated yoke, continuous into the collar and across the shoulder charts.
            // The jacket's closure and welts are fitted construction, not a second painted zipper.
            const edge = 1.315 - Math.min(x, 0.25) * 0.08;
            paint(panel, smoothstep(edge - 0.002, edge + 0.002, y));
            paint(trim, band(y - edge, 0.0014));
            if (arm) {
                paint(panel, smoothstep(2.72, 2.74, p.s));
                for (const at of [2.59, 2.66]) paint(trim, band((p.s - at) * 0.24, 0.0012));
            }
        } else if (look.pattern === 'fleet') {
            const edge = 1.285 - Math.min(x, 0.25) * 0.12;
            const yoke = smoothstep(edge - 0.006, edge + 0.006, y) * (1 - smoothstep(1.397, 1.400, y));
            paint(panel, yoke);
            paint(trim, band(y - edge, 0.0020) * (1 - smoothstep(0.23, 0.27, x)));
            if (arm) {
                paint(panel, range(p.s, 2.69, 3.2));
                for (const at of [2.52, 2.59, 2.66]) paint(trim, band((p.s - at) * 0.24, 0.0014));
            }
            if (torso && front && y > 0.97 && y < 1.40) {
                const zipper = 0;
                paint(trim, band(R[0] - zipper, 0.0015));
                paint(mixc(main, trim, 0.24), band(R[0] - zipper - 0.004, 0.0007) * (Math.floor(y / 0.0035) % 2));
                // A breast welt and a small rank bar below the shoulder yoke.
                paint(trim, band(y - 1.252, 0.0010) * range(R[0], 0.045, 0.103));
                // Rank pips on the right of the collar: two gold squares.
                for (const px0 of [0.036, 0.05]) paint(trim, range(R[0], px0, px0 + 0.0085) * range(y, 1.405, 1.4135));
            }
            if (torso) {
                // Piped collar: a trim band round the neckline's edge.
                if (p.vm >= 0 && y > 1.36) paint(trim, 1 - smoothstep(0.0032, 0.0046, p.vm));
                // Princess seams down the front and back below the yoke, mirrored, and the side seams: sewn lines a shade
                // darker than the cloth.
                const seamC = mixc(main, [0, 0, 0], 0.4), under = 1 - smoothstep(edge - 0.008, edge - 0.004, y);
                paint(seamC, band(x - (0.098 + 0.035 * Math.max(0, 1.22 - y)), 0.0008) * smoothstep(0.92, 0.94, y) * under * 0.85);
                paint(seamC, band(Math.abs(p.ang) - Math.PI / 2, 0.0008 / Math.max(p.rad || 0.13, 0.05)) * under * 0.85);
            }
        } else if (look.pattern === 'technical') {
            const side = torso ? smoothstep(0.11, 0.14, x) : smoothstep(0.82, 0.94, Math.abs(Math.sin(p.ang)));
            paint(panel, side * (1 - smoothstep(1.27, 1.31, y)));
            if (torso) {
                paint(trim, band(x - 0.115, 0.0015) * range(y, 0.97, 1.31));
                if (front) paint(panel, range(y, 1.23, 1.30) * range(x, 0.045, 0.10));
                paint(trim, band(y - 1.02, 0.0015));
            } else {
                paint(trim, band(Math.abs(p.ang) - 1.12, 0.012));
                paint(main, range(p.s, 1.72, 2.25) * (arm ? 1 : 0));
            }
        } else {
            const pressure = look.pattern === 'pressure';
            const chest = front ? range(y, 1.13, 1.325) * (1 - smoothstep(0.112, 0.128, x)) : 0;
            paint(panel, chest);
            // The raised sewn panel edge comes from the construction mesh.
            if (torso) {
                paint(trim, range(y,.944,.974));
                if (front) paint(trim, band(R[0], 0.0014) * range(y, 0.985, 1.40));
                // Two service-pocket flaps, with an inset stitched edge.
                if (front) for (const side of [-1, 1]) {
                    const pocket = range(R[0] * side, 0.057, 0.117) * range(y, 1.045, 1.105);
                    paint(mixc(main, trim, 0.20), pocket);
                    paint(trim, band(y - 1.094, 0.0015) * range(R[0] * side, 0.061, 0.113));
                }
                paint(trim, range(y, 1.40, 1.46));
            } else {
                const joint = arm ? 2 : 1;
                const flex = range(p.s, joint - 0.16, joint + 0.16);
                paint(mixc(main,trim,.55), flex);
                if (arm) paint(trim, range(p.s, 2.8, 3.1));
                else paint(panel, range(p.s, 0.2, 0.72) * smoothstep(0.85, 0.95, Math.abs(Math.sin(p.ang))));
            }
        }
        const light = lightMask(look, p);
        return light > 0 ? mixc(color, Outfit.linear(look.lightColor || '#70dfff'), light * 0.65) : color;
    }

    /**
     * A texel's linear color for a look at a point described by `p` (chart and
     * body values; `p.px` meters a texel). `fab`: { kind (the cloth's tile,
     * RRCharacterFabric), hip (the average body's hip height) } for the wear
     * the cloth takes.
     */
    function shade(look, colors, p, fab, outBuf, quick) {
        const c1 = colors[0], c2 = colors[1], trim = colors[2];
        let t = 0, direct = null;
        const sc = look.scale || 1, px = p.px || 0, printU = p.printU ?? p.cu, printV = p.printV ?? p.cv;
        const s = (p.fam === 0 ? p.y * 7.3 : p.s * 1.2) * sc, a = p.ang;
        // One texel's width in the print's own measure: around the body (meters) and along it.
        const wu = px * sc, ws = px * sc * (p.fam === 0 ? 7.3 : 1.2 / Math.max(p.su || 0.25, 1e-3));
        const pat = look.pattern;
        if (pat && pat !== 'solid') switch (pat) {
            case 'fleet': case 'officer': case 'technical': case 'expedition': case 'pressure': direct = futuristic(look, colors, p); break;
            case 'stripes': t = pulse(p.y * 14.6 * sc, 0.5, px * 14.6 * sc); break;
            case 'pinstripes': t = pulse(s * 6, 0.12, ws * 6); break;
            case 'vstripes': { const n=Math.max(1,Math.round(TAU*(p.fam===0?.13:p.fam===1||p.fam===2?.045:.07)*12*sc));t=pulse(a/TAU*n,.5,px/(TAU*(p.fam===0?.13:p.fam===1||p.fam===2?.045:.07))*n);break; }
            case 'checker': {
                const A = pulse(s, 0.5, ws), B = pulse(printU * 6 * sc, 0.5, wu * 6);
                t = A * (1 - B) + (1 - A) * B;
                break;
            }
            case 'plaid': {
                const u = pulse(s * 1.6, 0.28, ws * 1.6), v = pulse(printU * 9 * sc, 0.28, wu * 9);
                const fine = Math.max(pulse(s * 6.4, 0.08, ws * 6.4), pulse(printU * 36, 0.08, px * 36));
                t = Math.min(1, 0.5 * u + 0.5 * v + 0.25 * fine);
                break;
            }
            case 'gradient': { const k = Math.max(0, Math.min(1, (p.s - (look.from ?? 0)) / ((look.to ?? 4) - (look.from ?? 0)))); t = k * k * (3 - 2 * k); break; }
            case 'halves': t = p.rest[0] < 0 ? 1 : 0; break;
            case 'camo': {
                const v = noise(p.rest[0] * 9 + 3.1, p.rest[1] * 9 + p.rest[2] * 4) + 0.6 * noise(p.rest[2] * 13 - 7, p.rest[1] * 11 + p.rest[0] * 3);
                t = v > 1.05 ? 1 : v < 0.55 ? 0.5 : 0;
                break;
            }
            case 'panels': {
                // Piping laid out on the average body (rest positions), so it is level, mirrored left to right and the
                // same on every body: bands round the trunk at the chest and the waist, princess lines down the front
                // and back from the shoulder seam to the waist band, rings round the limbs at the elbow, knee and cuff, and a
                // side seam down the trunk and the outside of each limb that meets the trunk's at the hip and armpit.
                const R = printPosition(look,p), w = Math.max(px*.8,.00045), half=.00075;
                let seam = 0;
                if (p.fam === 0) {
                    for (const yy of [1.03, 1.29]) seam = Math.max(seam, line(R[1] - yy, half, w));
                    const x = Math.abs(R[0]), lean = Math.max(0, Math.min(1, (R[1] - 1.29) / 0.13));
                    seam = Math.max(seam, line(x - (0.082 + 0.03 * lean), half * 0.8, w) * smoothstep(1.025, 1.035, R[1]) * (1 - smoothstep(1.41, 1.43, R[1])));
                    seam = Math.max(seam, line(Math.abs(a) - Math.PI / 2, half, w / Math.max(p.rad || 0.13, 0.05)) * (1 - smoothstep(1.36, 1.40, R[1])));
                } else {
                    const at = p.fam <= 2 ? [2.02, 2.86] : [1.02, 1.86], su = p.su || 0.24;
                    for (const sv of at) seam = Math.max(seam, line((p.s - sv) * su, half, w));
                    // The outside of the limb only (legs: + angles are outward on both; arms: the top of the arm).
                    seam = Math.max(seam, line((a - Math.PI / 2) * (p.rad || 0.05), half, w) * smoothstep(0.15, 0.3, p.s));
                }
                t = seam*.8;
                break;
            }
            case 'mail': {
                // Dark gaps are part of the ring structure, not polished metal.
                // Carry them in base color as well as the normal/occlusion tile
                // so the linked rows remain legible at ordinary prop distance.
                let wire=0;const sample={};
                for(const dx of [-.3,0,.3])for(const dy of [-.3,0,.3]){sample.ao=1;Fabric.KINDS.mail.sample((p.cu+dx*px)/.028,(p.cv+dy*px)/.022,sample);wire+=sample.m;}
                direct=c1.map(v=>v*(.13+.87*wire/9));break;
            }
            case 'scales': {
                const rx = p.cu / 0.016, ry = p.cv / 0.012;
                const row = Math.floor(ry), fx = fract(rx + (row & 1) * 0.5) - 0.5, fy = fract(ry);
                t = Math.min(1, Math.hypot(fx, fy - 0.1) * 1.6);
                break;
            }
            case 'quilted': {
                const w = px * 1.4 / 0.04;
                // The diamond courses follow physical height across the whole chest.
                const R=p.surface||p.rest,u=R[0],v=R[1];
                t = .52 * Math.max(line(fract((u + v) / 0.04) - 0.5, 0.028, w), line(fract((u - v) / 0.04) - 0.5, 0.028, w));
                break;
            }
            case 'honeycomb': {
                const R=.009/sc,x=(p.surface||p.rest)[0],y=p.y,row=Math.round(y/(R*1.5));let d=Infinity;
                for(let j=-1;j<=1;j++)for(let k=-1;k<=1;k++){
                    const rr=row+j,col=Math.round(x/(R*Math.sqrt(3))-(rr&1)*.5)+k;
                    const dx=Math.abs(x-(col+(rr&1)*.5)*R*Math.sqrt(3)),dy=Math.abs(y-rr*R*1.5);
                    d=Math.min(d,Math.max(dx,dx*.5+dy*.8660254)-R*.8660254);
                }
                t=.50*line(d,.00045,px)*smoothstep(1.42,1.32,p.y)*(p.fam===0?1:0);break;
            }
            case 'circuits': {
                // One tree of routed traces, rising from the waist; no repeated circuit tiles.
                const x=(p.surface||p.rest)[0],y=p.y,lo=.92,hi=1.38,gate=p.fam===0?smoothstep(hi+.02,hi,y):0;
                const segment=(a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],q=Math.max(0,Math.min(1,((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy)));return Math.hypot(x-a[0]-q*dx,y-a[1]-q*dy);};
                let d=segment([0,lo],[0,hi-.03]),node=0;
                for(const side of [-1,1])for(let j=0;j<5;j++){const root=lo+.035+j*.073,end=[side*(.045+j*.026),Math.min(hi,root+.13)],elbow=[end[0],root+.075];d=Math.min(d,segment([0,root],[side*.018,root]),segment([side*.018,root],elbow),segment(elbow,end));node=Math.max(node,line(Math.hypot(x-end[0],y-end[1])-.003,.0007,px));}
                t=Math.max(line(d,.0008,px),node)*gate*.88;break;
            }
            case 'visor': t = p.fam === 0 && Math.abs(a) < 1.0 && p.s > 5.0 && p.s < 5.62 ? 1 : 0; break;
            case 'studs': {
                const fx = fract(printU / 0.03) - 0.5, fy = fract(printV / 0.03) - 0.5;
                direct = mixc(c1, trim, line(Math.hypot(fx, fy), 0.18, px / 0.03));
                break;
            }
            // Drawn prints: four samples a quarter texel apart, so their outlines are smooth.
            case 'floral': case 'paisley': {
                const draw = look.pattern === 'floral' ? floral : paisley, q = px / 4, sum = [0, 0, 0];
                const at = { ...p };
                for (const [du, dv] of [[-q, -q], [q, -q], [-q, q], [q, q]]) {
                    at.cu = printU + du; at.cv = printV + dv;
                    const c = draw(at, sc, c1, c2, trim);
                    sum[0] += c[0] / 4; sum[1] += c[1] / 4; sum[2] += c[2] / 4;
                }
                direct = sum;
                break;
            }
            case 'emblem': direct = emblem(p, look, c1, c2, trim); break;
            default: t = 0;
        }
        const out = outBuf || [0, 0, 0];
        let r0, g0, b0;
        if (direct) { r0 = direct[0]; g0 = direct[1]; b0 = direct[2]; }
        else if (t <= 0) { r0 = c1[0]; g0 = c1[1]; b0 = c1[2]; }
        else if (t >= 1) { r0 = c2[0]; g0 = c2[1]; b0 = c2[2]; }
        else { r0 = c1[0] + (c2[0] - c1[0]) * t; g0 = c1[1] + (c2[1] - c1[1]) * t; b0 = c1[2] + (c2[2] - c1[2]) * t; }
        if (look.mark) { out[0] = r0; out[1] = g0; out[2] = b0; const mr = Marks.garment(out, look.mark, p); r0 = mr[0]; g0 = mr[1]; b0 = mr[2]; }
        // Edges filtered over a texel (never less than half a millimeter).
        const aa = px * 0.6 > 0.0005 ? px * 0.6 : 0.0005;
        // A trim: an even band in from the cut edge (its width in the garment's own units, about 15 cm each),
        // its inner edge a clean line rather than a stair of texels.
        const bindingWidth = look.bindingWidth ?? look.trimWidth * 0.15;
        const edgeDistance = look.surfaceBinding && p.val < 0 ? p.cv : p.vm;
        const trimAllowed = 1 - smoothstep(0.1, 0.9, p.trimSuppressed || 0);
        const band = (!look.physicalBinding || look.surfaceBinding) && look.trimWidth && edgeDistance >= 0 ? (1 - smoothstep(bindingWidth - aa, bindingWidth + aa, edgeDistance)) * trimAllowed : 0;
        if (band > 0) { r0 += (trim[0] - r0) * band; g0 += (trim[1] - g0) * band; b0 += (trim[2] - b0) * band; }
        if (quick) {
            const kq = p.val < 0 ? 0.6 : 1;
            out[0] = r0 * kq; out[1] = g0 * kq; out[2] = b0 * kq; out.length = 3;
            return out;
        }
        const pRest = p.rest;
        const materialU = pRest[0] + pRest[2] * 0.6, materialV = pRest[1];
        const kind = fab && fab.kind;
        const hard = look.material === 'metal' || look.material === 'gold';
        let k;
        if (hard) {
            // Brushed metal, its cut edges catching the light like a rolled rim.
            k = 0.94 + 0.08 * noise(p.cu * 60, p.cv * 6) + 0.18 * (1 - smoothstep(0, 0.006, p.vm));
        } else {
            const leather = look.material === 'leather' || look.material === 'rubber' || look.material === 'suede';
            // A slow unevenness of the dye or the hide (the weave and grain themselves are the cloth's tile).
            k = leather
                ? 0.95 + 0.05 * noise(materialU * 60, materialV * 60) + 0.05 * noise(materialU * 14, materialV * 14)
                : 0.97 + 0.025 * noise(materialU * 160, materialV * 160) + 0.015 * noise(materialU * 9, materialV * 9);
            // A hem: the edge turned under (a little darker for the double layer), stitched a finger's width in.
            if (p.vm >= 0 && p.vm < 0.014 + aa) {
                const hem = (1 - smoothstep(0.014 - aa, 0.014 + aa, p.vm)) * (1 - band) * trimAllowed;
                k *= 1 - 0.05 * hem;
                const stitch = line(p.vm - 0.006, 0.00055, aa) * pulse((p.edgeAlong ?? p.cu) / 0.003, 0.55, px / 0.003) * hem;
                if (stitch > 0) {
                    const lum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0;
                    k *= 1 + ((lum > 0.25 ? 0.72 : 1.45) - 1) * stitch;
                }
            }
            // Leather and rubber: the cut edge burnished darker.
            if (leather && p.vm >= 0) k *= 1 - 0.22 * (1 - smoothstep(0.003 - aa, 0.003 + aa, p.vm));
            if (p.vm >= 0) {
                out[0] = r0; out[1] = g0; out[2] = b0;
                wearInPlace(out, kind, p, fab, look);
                r0 = out[0]; g0 = out[1]; b0 = out[2];
            }
            // New cloth's own character at a distance (a worn piece's is RRCharacterWear's).
            if (!look.wearInfo) {
                const lum = 0.2126 * r0 + 0.7152 * g0 + 0.0722 * b0, ct = clothTone(kind, p) - 1;
                k *= 1 + ct * (1 + 0.8 * (1 - smoothstep(0.015, 0.15, lum)));
                k *= Fabric?.dye ? Fabric.dye(kind, p.surface || pRest, px) : 1;
            }
        }
        // The rim's inner face, toward the body, in shadow.
        if (p.val < 0) k *= 0.6;
        out[0] = r0 * k; out[1] = g0 * k; out[2] = b0 * k; out.length = 3;
        // A worn piece (its look's `wearInfo`): weathered, its holes cut out of the picture's alpha.
        return look.wearInfo && Wear ? Wear.paint(out, look, p) : out;
    }

    /**
     * The wear a cloth takes where it is worn: denim faded along its seams and
     * hems, over the knees and the seat, its warp dyed in faint streaks;
     * leather polished lighter where it rubs; every hem low on the leg a
     * little dusty.
     */
    /**
     * How a new cloth reads from across a room, in its own meters (cu round, cv along), always smooth
     * texel to texel (the weave itself is the cloth's tile): denim's unevenly dyed warp in long
     * vertical streaks and its seams pressed lighter; a knit's heathered yarn; a shirting's fine
     * melange; worsted's faint twill shade; canvas's slubbed rows; felted wool's mottle.
     */
    function clothTone(kind, p) {
        // Dye variation follows one neutral-space field through chart and limb
        // boundaries. Chart-local noise painted unrelated stripes on adjoining faces.
        const R=p.rest||p.surface,cu=R?R[0]+R[2]*.6:p.cu,cv=R?R[1]:p.cv;
        switch (kind) {
            case 'denim': return 1+(noise(cu*180,cv*18)-.5)*.028+(noise(cu*17,cv*13)-.5)*.025;
            case 'jersey': case 'rib': return 1 + (noise(cu * 40, cv * 40) - 0.5) * 0.025 + (noise(cu * 8, cv * 8) - 0.5) * 0.012;
            case 'poplin': return 1 + (noise(cu * 70, cv * 70) - 0.5) * 0.025 + (noise(cu * 12, cv * 12) - 0.5) * 0.012;
            case 'suiting': return 1 + (noise((cu + cv) * 70, (cu - cv) * 8) - 0.5) * 0.025 + (noise(cu * 10, cv * 10) - 0.5) * 0.015;
            case 'canvas': return 1 + (noise(cu * 22, cv * 260) - 0.5) * 0.035 + (noise(cu * 8, cv * 8) - 0.5) * 0.025;
            case 'felt': return 1 + (noise(cu * 30, cv * 30) - 0.5) * 0.035 + (noise(cu * 7, cv * 7) - 0.5) * 0.02;
            default: return 1;
        }
    }

    function wearInPlace(rgb, kind, p, fab, look) {
        const R = p.rest, edge = 1 - smoothstep(0, 0.016, p.vm);
        let r = rgb[0], g = rgb[1], b = rgb[2];
        if (kind === 'denim') {
            const leg = p.fam === 3 || p.fam === 4;
            const ks = (p.s - 1) / 0.2;
            const knee = leg ? smoothstep(0.1, 0.8, Math.cos(p.ang)) * Math.exp(-(ks * ks)) : 0;
            const hip = fab && fab.hip || 0.885;
            let seat = 0;
            if (p.fam === 0 && R[2] < -0.02) { const sy = (R[1] - hip + 0.09) / 0.06; seat = Math.exp(-(sy * sy)) * smoothstep(-0.02, -0.07, R[2]); }
            const ts = (p.s - 0.25) / 0.18;
            const thigh = leg ? smoothstep(0.3, 0.9, Math.cos(p.ang)) * Math.exp(-(ts * ts)) * 0.6 : 0;
            let faded = edge * 0.75;
            if (knee > faded) faded = knee;
            if (seat * 0.8 > faded) faded = seat * 0.8;
            if (thigh > faded) faded = thigh;
            if (faded > 1) faded = 1;
            const streak = 1 + (noise((R[0] + R[2] * 0.6) * 230, R[1] * 24) - 0.5) * 0.022;
            const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
            const wr = Math.min(1, (r * 0.8 + lum * 0.2) * 1.9 + 0.03);
            const wg = Math.min(1, (g * 0.8 + lum * 0.2) * 1.9 + 0.03);
            const wb = Math.min(1, (b * 0.8 + lum * 0.2) * 1.9 + 0.03);
            const wf = faded * 0.06;
            r = (r + (wr - r) * wf) * streak;
            g = (g + (wg - g) * wf) * streak;
            b = (b + (wb - b) * wf) * streak;
        } else if (kind === 'leather' || kind === 'suede') {
            let joint = 0;
            if (p.fam === 1 || p.fam === 2) { const js = (p.s - 2) / 0.18; joint = Math.exp(-(js * js)); }
            else if (p.fam === 3 || p.fam === 4) { const js = (p.s - 1) / 0.18; joint = Math.exp(-(js * js)) * smoothstep(0, 0.8, Math.cos(p.ang)); }
            const rub = (joint * 0.6 > edge * 0.25 ? joint * 0.6 : edge * 0.25) * (kind === 'suede' ? 0.5 : 1);
            const mul = 1 + 0.22 * rub;
            r *= mul; g *= mul; b *= mul;
        }
        if (R[1] < 0.45 && p.vm < 0.07) {
            const low = 1 - smoothstep(0.22, 0.45, R[1]);
            const dust = (1 - smoothstep(0, 0.07, p.vm)) * low * (look && !look.wearInfo ? 0.04 : 0.16);
            if (dust > 0) { r += (0.3 - r) * dust; g += (0.26 - g) * dust; b += (0.21 - b) * dust; }
        }
        rgb[0] = r; rgb[1] = g; rgb[2] = b;
    }

    /**
     * The layout of an outfit's pieces: charts packed into one picture,
     * painted, and each merged part's vertices as references back into the
     * laid pieces. `entries` [{ laid, look, skirt, name, roughness,
     * metalness, doubleSided }]. Depends on the outfit only.
     */
    function layout(pack, entries, options) {
        const an = Outfit.anatomy(pack);
        const size = (options && options.size) || 1024, pad = Math.min(12,Math.max(1,Math.ceil(size/256)));
        const all = [];
        entries.forEach((e, ei) => {
            for (const c of charts(an, e.laid, e.skirt, e.look.pattern==='mail')) { c.entry = ei; all.push(c); }
        });
        let area = 0;
        for (const c of all) area += (c.max[0] - c.min[0] + 0.01) * (c.max[1] - c.min[1] + 0.01);
        let scale = Math.min(size*.70, Math.sqrt(size * size * 0.62 / Math.max(area, 1e-6)));
        while (!pack_(all, size, scale, pad)) {
            scale *= 0.92;
            if(scale < .125){
                // A tiny requested thumbnail may have fewer texels than the
                // isolated panels need even at their minimum footprint. Grow
                // only these small atlases instead of reintroducing overlaps.
                if(size<256)return layout(pack,entries,{...options,size:size*2});
                throw new Error('Outfit atlas cannot fit its charts at '+size+' pixels');
            }
        }

        const quick = !!(options && options.quick);
        const luminous = entries.some(e => e.look.lightStyle && e.look.lightStyle !== 'none' && e.look.lightIntensity > 0);
        // The cloth's own repeating tiles on TEXCOORD_1 (512+ previews and 2048 saves; 256 thumbnails and Stage 1 quick skip tiles).
        const tiled = !quick && size >= 512 && !!Fabric;
        const fabs = entries.map(e => fabricOf(an, e));
        // Painted on helper threads where there are some (RRHelperThreads), each its share of the charts, while the parts'
        // vertices are listed here; else here, chart by chart.
        const helping = quick ? null : paintOnHelpers(an, entries, all, size, scale, luminous);
        let data = helping ? null : new Uint8Array(size * size * 4), filled = helping ? null : new Uint8Array(size * size);
        let emission = !helping && luminous ? new Uint8Array(size * size * 4) : null;
        const edges = (helping || quick) ? null : entries.map(e => edgeOf(an, e));
        const groups = new Map(), maps = [];
        for (const c of all) {
            const e = entries[c.entry], fab = fabs[c.entry];
            const kind = tiled ? fab.kind : null;
            // One part per finish and per cloth: each its own tiles.
            const key = [e.roughness, e.metalness, !!e.doubleSided, kind || ''].join('|');
            let g = groups.get(key);
            if (!g) {
                groups.set(key, g = { e, kind, span: null, names: new Set(), refs: [], uvs: [], uvs1: [], index: [], map: new Map() });
                const t = kind && Fabric.tile(kind);
                if (t) { g.span = t.span; for (const pic of [t.normal, t.orm]) if (!maps.includes(pic)) maps.push(pic); }
                else g.kind = null;
            }
            g.names.add(e.name);
            // A torn piece's holes are cut out of the picture (alpha): its part is drawn cut out.
            if (e.look.wearInfo && e.look.wearInfo.holes.length) g.holes = true;
            const chartKey = c.entry + ':' + c.fam + ':' + (c.projection||'chain');
            let ofChart = g.map.get(chartKey);
            if (!ofChart) g.map.set(chartKey, ofChart = new Map());
            const vertexFor = corner => {
                // A point exactly on the rear seam may be -PI in one
                // triangle and +PI in the next. Both passed the old >PI
                // test, welding opposite UV edges into a stretched fan.
                // (By the chart, then the vertex, then where it lies across the chart, as numbers: one text key for
                // each corner of each triangle was the largest single cost of a layout.)
                const across = Math.round(corner.cu * 1e8);
                let at = ofChart.get(corner.v);
                if (!at) ofChart.set(corner.v, at = new Map());
                let i = at.get(across);
                if (i !== undefined) return i;
                i = g.refs.length / 2;
                at.set(across, i);
                g.refs.push(c.entry, corner.v);
                g.uvs.push((c.at[0] + (corner.cu - c.min[0]) * scale) / size, (c.at[1] + (corner.cv - c.min[1]) * scale) / size);
                // The second coordinates: the chart's own meters, in tiles of the cloth.
                if (g.span) g.uvs1.push(corner.cu / g.span[0], corner.cv / g.span[1]);
                return i;
            };
            for (const tri of c.tris) g.index.push(vertexFor(tri[0]), vertexFor(tri[1]), vertexFor(tri[2]));
            if (!helping) paintChart(c, e, fab, edges ? edges[c.entry] : null, scale, size, data, filled, emission, quick);
        }
        if (helping) {
            const painted = helping.wait();
            if (painted) ({ data, filled, emission } = painted);
            else {
                // A helper failed: painted here after all, the same way.
                data = new Uint8Array(size * size * 4); filled = new Uint8Array(size * size); emission = luminous ? new Uint8Array(data.length) : null;
                const edgesHere = entries.map(e => edgeOf(an, e));
                for (const c of all) paintChart(c, entries[c.entry], fabs[c.entry], edgesHere[c.entry], scale, size, data, filled, emission);
            }
        }
        if (emission) dilate(emission, filled.slice(), size, pad + 1);
        dilate(data, filled, size, pad + 1);
        return {
            groups: [...groups.values()].map(g => ({ name: [...g.names].join(', ').slice(0, 60) || 'Outfit', refs: Uint32Array.from(g.refs), uvs: Float32Array.from(g.uvs), index: Uint32Array.from(g.index),
                roughness: g.e.roughness, metalness: g.e.metalness, doubleSided: g.e.doubleSided, material: g.e.look.material, ...(g.holes ? { cutout: true } : {}),
                ...(g.kind ? { fabric: g.kind, uvs1: Float32Array.from(g.uvs1) } : {}) })),
            texture: { width: size, height: size, data, name: 'outfit.png' },
            // The cloths' tiles the parts name (relief, and occlusion/roughness/metal), for the outfit's pictures.
            maps,
            normal: null,
            emission: emission ? { width: size, height: size, data: emission, name: 'outfit-glow.png' } : null,
            scale
        };
    }

    /** The cloth's tile and the wear it takes: { kind (RRCharacterFabric's), hip (the average body's hip height) }. */
    function fabricOf(an, e) {
        const hip = an.chains && an.chains.spine ? an.chains.spine[0][1] : 0.885;
        // Tailored trousers cut from the trousers garment are suit cloth, not denim (no twill streaks, whiskers or faded knees).
        // Camouflage is printed on ripstop: a uniform's shirt and trousers take its grid, not shirting or denim.
        const kindOf = e => { const k = Fabric ? Fabric.kindFor(e.look.material, e.garment, e.look.pattern) : null; if (e.look.pattern === 'camo' && e.look.material === 'cloth' && ['poplin', 'denim', 'canvas', 'jersey'].includes(k)) return 'ripstop'; return k === 'denim' && e.item && e.item.trouserStyle === 'tailored' && e.look.material !== 'denim' ? 'suiting' : k; };
        const kind = kindOf(e);
        return { kind: kind && Wear ? Wear.fabricKind(kind, e.look, e.garment) : kind, hip };
    }
    const edgeOf = (an, e) => edgeField(an, e.laid.piece, Math.max(0.02, (e.look.trimWidth || 0) * 0.15 + 0.004), e.laid);

    /** Paints one chart's texels: its triangles in order (where two meet, the later one's texel stands). */
    function paintChart(c, e, fab, edge, scale, size, data, filled, emission, quick) {
        const colors = [Outfit.linear(e.look.color), Outfit.linear(e.look.color2 || e.look.color), Outfit.linear(e.look.trim || e.look.color2 || e.look.color)];
        const glow = Outfit.linear(e.look.lightColor || '#70dfff').map(v => v * (e.look.lightIntensity || 0));
        const px = 1 / scale, edgeReach = edge ? edge.reach : 0, outRgb = [0, 0, 0], outGlow = [0, 0, 0];
        const color = p => {
            // The cut edge's distance at this very texel, not drawn straight across a triangle three centimeters wide.
            if (p.exact && edge) p.vm = p.edgeCandidates ? Math.min(edgeReach, edge.at(p.surface, p.edgeCandidates, p)) : edgeReach;
            p.px = px;
            return shade(e.look, colors, p, fab, outRgb, quick);
        };
        const light = p => { const mask = lightMask(e.look, p); outGlow[0] = glow[0] * mask; outGlow[1] = glow[1] * mask; outGlow[2] = glow[2] * mask; return outGlow; };
        for (let ti = 0; ti < c.tris.length; ti++) {
            const tri = c.tris[ti];
            if (tri.exact && edge) tri.edgeCandidates = edge.forTriangleOrNull(tri[0].v, tri[1].v, tri[2].v);
            raster(tri, c, scale, size, data, filled, color, emission, light);
        }
    }

    /**
     * The outfit picture painted on helper threads (RRHelperThreads), the charts shared out by their size; each chart
     * is painted whole by one helper, and charts are packed apart (`pad` texels), so the picture is the same to the byte
     * as one painted here. Started: { wait() } gives { data, filled, emission } in ordinary arrays, or null if a helper
     * failed; null where there are no helpers.
     */
    function paintOnHelpers(an, entries, all, size, scale, luminous) {
        const Threads = helperThreads();
        // Below 2048, structured-cloning entries and re-running charts()+edgeOf() across worker threads costs more than
        // painting single-threaded on weak/mid CPUs; keep helper threads for 2048+ save/export atlases.
        if (!Threads || size < 2048 || all.length < 8 || typeof __filename === 'undefined') return null;
        // (A garment whose picture is made by its own code, a light pattern's glowMask, cannot be sent to a helper.)
        if (entries.some(e => e && Object.values(e.look || {}).some(v => typeof v === 'function'))) return null;
        const n = Threads.count();
        if (n < 2) return null;
        // Each piece its own helpers, as many as its share of the picture (a helper works out the charts of every
        // piece it paints: one piece each, where there are helpers enough); in a piece, largest chart first, each to
        // its helper with least so far.
        const areaOf = c => (c.max[0] - c.min[0]) * (c.max[1] - c.min[1]) + 1e-4, byPiece = new Map();
        all.forEach((c, i) => { let g = byPiece.get(c.entry); if (!g) byPiece.set(c.entry, g = { list: [], area: 0, helpers: [] }); g.list.push(i); g.area += areaOf(c); });
        const groups = [...byPiece.values()], bins = Array.from({ length: n }, () => []);
        if (groups.length <= n) {
            const count = groups.map(() => 1);
            for (let left = n - groups.length; left > 0; left--) { let k = 0; for (let j = 1; j < groups.length; j++) if (groups[j].area / count[j] > groups[k].area / count[k]) k = j; count[k]++; }
            let next = 0;
            groups.forEach((g, j) => { for (let q = 0; q < count[j]; q++) g.helpers.push(next++); });
        } else for (const g of groups) g.helpers = Array.from({ length: n }, (_, k) => k);
        const loads = new Float64Array(n);
        for (const g of groups) {
            g.list.sort((a, b) => areaOf(all[b]) - areaOf(all[a]));
            for (const i of g.list) { let k = g.helpers[0]; for (const j of g.helpers) if (loads[j] < loads[k]) k = j; loads[k] += areaOf(all[i]); bins[k].push(i); }
        }
        // Each chart by its piece and its place among that piece's charts (the helper works them out again from the piece).
        const nth = new Map(), place = all.map(c => { const k = nth.get(c.entry) || 0; nth.set(c.entry, k + 1); return k; });
        const anId = idOf(an), len = size * size * 4;
        const shared = [Threads.shared(len), Threads.shared(size * size), luminous ? Threads.shared(len) : null];
        let run;
        const touched = [];
        try { run = Threads.start(__filename, 'paintCharts', (k, memo) => {
            if (!bins[k].length) return null;
            const charts = bins[k].sort((a, b) => a - b).map(i => [all[i].entry, place[i], all[i].at[0], all[i].at[1]]);
            const pieces = {};
            for (const [ei] of charts) pieces[ei] = entries[ei];
            const job = { anId, anatomy: memo.anId === anId ? null : an, entries: pieces, size, scale, charts };
            touched.push([memo, memo.anId]);
            memo.anId = anId;
            return job;
        }, shared); } catch (e) { for (const [memo, prev] of touched) memo.anId = prev; return null; }   // (anything else that cannot be sent: painted here)
        if (!run) { for (const [memo, prev] of touched) memo.anId = prev; return null; }
        return { wait: () => run.wait() ? { data: new Uint8Array(new Uint8Array(shared[0], 0, len)), filled: new Uint8Array(new Uint8Array(shared[1], 0, size * size)), emission: luminous ? new Uint8Array(new Uint8Array(shared[2], 0, len)) : null } : null };
    }
    let helpers;
    function helperThreads() {
        if (helpers === undefined) {
            helpers = root.RRHelperThreads || null;
            if (!helpers && typeof require === 'function' && typeof __dirname !== 'undefined') try { helpers = require(require('path').join(__dirname, '..', 'HelperThreads.js')); } catch (e) { helpers = null; }
        }
        return helpers;
    }
    const ids = new WeakMap();
    let lastId = 0;
    const idOf = o => { let id = ids.get(o); if (!id) ids.set(o, id = ++lastId); return id; };

    /** On a helper: its charts of the outfit picture, into the shared picture (see paintOnHelpers); a band of a shoe picture's rows. */
    let helperAnatomy = null, helperShoe = null;
    const threadTasks = {
        shoeRows(job, shared) {
            if (job.paint) helperShoe = { id: job.id, paint: job.paint };
            if (!helperShoe || helperShoe.id !== job.id) throw new Error('No shoe for its picture');
            const W = job.W;
            shoeTexels(helperShoe.paint, job.look, W, new Uint8Array(shared[0], 0, W * W * 4), new Uint8Array(shared[1], 0, W * W), job.j0, job.j1);
        },
        paintCharts(job, shared) {
            if (job.anatomy) helperAnatomy = { id: job.anId, an: job.anatomy };
            if (!helperAnatomy || helperAnatomy.id !== job.anId) throw new Error('No anatomy for the outfit picture');
            const an = helperAnatomy.an, size = job.size, len = size * size * 4;
            const data = new Uint8Array(shared[0], 0, len), filled = new Uint8Array(shared[1], 0, size * size), emission = shared[2] ? new Uint8Array(shared[2], 0, len) : null;
            const made = new Map();
            const of = ei => {
                let m = made.get(ei);
                if (!m) { const e = job.entries[ei]; made.set(ei, m = { e, charts: charts(an, e.laid, e.skirt, e.look.pattern === 'mail'), fab: fabricOf(an, e), edge: edgeOf(an, e) }); }
                return m;
            };
            for (const [ei, k, x, y] of job.charts) {
                const m = of(ei), c = m.charts[k];
                c.entry = ei; c.at = [x, y];
                paintChart(c, m.e, m.fab, m.edge, job.scale, size, data, filled, emission);
            }
        }
    };

    /** The parts of a layout on the pieces as laid now (the same outfit on any body). */
    function apply(lay, entries) {
        return lay.groups.map(g => {
            const n = g.refs.length / 2;
            const positions = new Float32Array(n * 3), normals = new Float32Array(n * 3), joints = new Uint8Array(n * 4), weights = new Float32Array(n * 4);
            for (let i = 0; i < n; i++) {
                const L = entries[g.refs[i * 2]].laid, v = g.refs[i * 2 + 1];
                positions[i * 3] = L.positions[v * 3]; positions[i * 3 + 1] = L.positions[v * 3 + 1]; positions[i * 3 + 2] = L.positions[v * 3 + 2];
                normals[i * 3] = L.normals[v * 3]; normals[i * 3 + 1] = L.normals[v * 3 + 1]; normals[i * 3 + 2] = L.normals[v * 3 + 2];
                for (let q = 0; q < 4; q++) { joints[i * 4 + q] = L.joints[v * 4 + q]; weights[i * 4 + q] = L.weights[v * 4 + q]; }
            }
            // Each vertex's reach down a hanging skirt (RRCharacterCloth), -1 off it; only on a part with some.
            let hang = null, tailoredWaist = false;
            for (let i = 0; i < n; i++) { const L = entries[g.refs[i * 2]].laid; if (L.hang) { hang = hang || new Float32Array(n).fill(-1); hang[i] = L.hang[g.refs[i * 2 + 1]]; tailoredWaist ||= !!L.sewnWaist; } }
            const part = Object.assign({ name: g.name, positions, normals, uvs: g.uvs, joints, weights, fabricRefs:Int32Array.from(g.refs), fabricFacing:Uint8Array.from({length:n},(_,i)=>entries[g.refs[i*2]].laid.vals[g.refs[i*2+1]]<0?1:0), index: g.index, roughness: g.roughness, metalness: g.metalness, doubleSided: g.doubleSided, texture: lay.texture.name }, lay.normal?{normalTexture:lay.normal.name,normalScale:.40}:{},hang ? { hang, ...(tailoredWaist?{tailoredWaist:true}:{}) } : {}, lay.emission ? { emissive: '#ffffff', emissiveTexture: lay.emission.name } : {});
            // The cloth's tile on the second coordinates; metal keeps its material's own polish round the tile's streaks.
            const hard = g.material === 'metal' || g.material === 'gold';
            if (g.cutout) { part.cutout = true; part.alphaCutoff = 0.5; }
            if (g.fabric && Fabric) Fabric.applyTo(part, g.fabric, null, { uvs1: g.uvs1, normalScale: g.fabric === 'quilted' ? .42 : g.fabric === 'rib' ? .38 : g.fabric === 'mail' ? .55 : /Worn$/.test(g.fabric) ? .55 : .78, roughness: hard ? g.roughness : undefined, sheenTexture: lay.texture.name });
            return part;
        });
    }

    /** Pieces into textured parts: { parts, texture }. */
    function build(pack, entries, options) {
        const lay = layout(pack, entries, options);
        return { parts: apply(lay, entries), texture: lay.texture, layout: lay };
    }
    const pack_ = pack;

    /** Paints one chart triangle's texels. */
    function raster(tri, chart, scale, size, data, filled, color, emission, light) {
        const A = tri[0], B = tri[1], C = tri[2], at0 = chart.at[0], at1 = chart.at[1], min0 = chart.min[0], min1 = chart.min[1];
        const px0 = at0 + (A.cu - min0) * scale, px1 = at0 + (B.cu - min0) * scale, px2 = at0 + (C.cu - min0) * scale;
        const py0 = at1 + (A.cv - min1) * scale, py1 = at1 + (B.cv - min1) * scale, py2 = at1 + (C.cv - min1) * scale;
        const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
        if (Math.abs(area) < 1e-9) return;
        const invArea = 1 / area;
        const minPx = px0 < px1 ? (px0 < px2 ? px0 : px2) : (px1 < px2 ? px1 : px2);
        const maxPx = px0 > px1 ? (px0 > px2 ? px0 : px2) : (px1 > px2 ? px1 : px2);
        const minPy = py0 < py1 ? (py0 < py2 ? py0 : py2) : (py1 < py2 ? py1 : py2);
        const maxPy = py0 > py1 ? (py0 > py2 ? py0 : py2) : (py1 > py2 ? py1 : py2);
        const x0 = Math.max(0, Math.floor(minPx) - 1), x1 = Math.min(size - 1, Math.ceil(maxPx) + 1);
        const y0 = Math.max(0, Math.floor(minPy) - 1), y1 = Math.min(size - 1, Math.ceil(maxPy) + 1);
        const tol = -0.75 / Math.sqrt(Math.abs(area));
        const aRest = A.rest, bRest = B.rest, cRest = C.rest, aSurf = A.surface, bSurf = B.surface, cSurf = C.surface;
        const pRest = [0, 0, 0], pSurf = [0, 0, 0];
        const p = { edgeCandidates: tri.edgeCandidates, fam: A.fam, s: 0, ang: 0, cu: 0, cv: 0, y: 0, val: 0, vm: 0, u: 0, printU: 0, printV: 0, trimSuppressed: 0, rest: pRest, surface: pSurf, su: A.su, rad: A.rad, exact: !!tri.exact, px: 1 / scale };
        const aPU = A.printU, bPU = B.printU, cPU = C.printU, aPV = A.printV, bPV = B.printV, cPV = C.printV;
        const aTS = A.trimSuppressed, bTS = B.trimSuppressed, cTS = C.trimSuppressed;
        const aS = A.s, bS = B.s, cS = C.s, aAng = A.ang, bAng = B.ang, cAng = C.ang;
        const aCu = A.cu, bCu = B.cu, cCu = C.cu, aCv = A.cv, bCv = B.cv, cCv = C.cv;
        const aY = A.y, bY = B.y, cY = C.y, aVal = A.val, bVal = B.val, cVal = C.val;
        const aVm = A.vm, bVm = B.vm, cVm = C.vm, aU = A.u, bU = B.u, cU = C.u;
        const ar0 = aRest[0], ar1 = aRest[1], ar2 = aRest[2], br0 = bRest[0], br1 = bRest[1], br2 = bRest[2], cr0 = cRest[0], cr1 = cRest[1], cr2 = cRest[2];
        const as0 = aSurf[0], as1 = aSurf[1], as2 = aSurf[2], bs0 = bSurf[0], bs1 = bSurf[1], bs2 = bSurf[2], cs0 = cSurf[0], cs1 = cSurf[1], cs2 = cSurf[2];
        for (let y = y0; y <= y1; y++) {
            const cy = y + 0.5, rowOff = y * size;
            for (let x = x0; x <= x1; x++) {
                const cx = x + 0.5;
                let w0 = ((px1 - cx) * (py2 - cy) - (px2 - cx) * (py1 - cy)) * invArea;
                if (w0 < tol) continue;
                let w1 = ((px2 - cx) * (py0 - cy) - (px0 - cx) * (py2 - cy)) * invArea;
                if (w1 < tol) continue;
                let w2 = 1 - w0 - w1;
                if (w2 < tol) continue;
                const o = rowOff + x;
                if (filled[o] === 2) continue;
                const inside = w0 >= 0 && w1 >= 0 && w2 >= 0;
                if (!inside) {
                    if (w0 < 0) w0 = 0; if (w1 < 0) w1 = 0; if (w2 < 0) w2 = 0;
                    const invWs = 1 / (w0 + w1 + w2); w0 *= invWs; w1 *= invWs; w2 *= invWs;
                }
                p.printU = aPU * w0 + bPU * w1 + cPU * w2; p.printV = aPV * w0 + bPV * w1 + cPV * w2;
                p.trimSuppressed = aTS * w0 + bTS * w1 + cTS * w2;
                p.s = aS * w0 + bS * w1 + cS * w2; p.ang = aAng * w0 + bAng * w1 + cAng * w2;
                p.cu = aCu * w0 + bCu * w1 + cCu * w2; p.cv = aCv * w0 + bCv * w1 + cCv * w2;
                p.y = aY * w0 + bY * w1 + cY * w2; p.val = aVal * w0 + bVal * w1 + cVal * w2;
                p.vm = aVm * w0 + bVm * w1 + cVm * w2; p.u = aU * w0 + bU * w1 + cU * w2;
                pRest[0] = ar0 * w0 + br0 * w1 + cr0 * w2; pRest[1] = ar1 * w0 + br1 * w1 + cr1 * w2; pRest[2] = ar2 * w0 + br2 * w1 + cr2 * w2;
                pSurf[0] = as0 * w0 + bs0 * w1 + cs0 * w2; pSurf[1] = as1 * w0 + bs1 * w1 + cs1 * w2; pSurf[2] = as2 * w0 + bs2 * w1 + cs2 * w2;
                const rgb = color(p), o4 = o * 4;
                data[o4] = toByte(rgb[0]); data[o4 + 1] = toByte(rgb[1]); data[o4 + 2] = toByte(rgb[2]);
                data[o4 + 3] = rgb.length > 3 ? Math.round(Math.max(0, Math.min(1, rgb[3])) * 255) : 255;
                if (emission) { const glow = light(p); emission[o4] = toByte(glow[0]); emission[o4 + 1] = toByte(glow[1]); emission[o4 + 2] = toByte(glow[2]); emission[o4 + 3] = 255; }
                filled[o] = inside ? 2 : 1;
            }
        }
    }

    /** Grows painted texels into the empty ones around them, `passes` texels deep (so filtering never reads black). */
    function dilate(data, filled, size, passes) {
        // Only the rim of what is painted can change: the whole picture is looked at once, then each pass walks the
        // texels the last one touched. (Rescanning 2048 x 2048 on every pass was a fifth of a character's build.)
        const seen = new Int32Array(size * size);
        let rim = [];
        const touch = (o, x, y, round) => {
            if (x + 1 < size && !filled[o + 1] && seen[o + 1] !== round) { seen[o + 1] = round; rim.push(o + 1); }
            if (x > 0 && !filled[o - 1] && seen[o - 1] !== round) { seen[o - 1] = round; rim.push(o - 1); }
            if (y + 1 < size && !filled[o + size] && seen[o + size] !== round) { seen[o + size] = round; rim.push(o + size); }
            if (y > 0 && !filled[o - size] && seen[o - size] !== round) { seen[o - size] = round; rim.push(o - size); }
        };
        for (let y = 0, o = 0; y < size; y++) for (let x = 0; x < size; x++, o++) if (filled[o]) touch(o, x, y, 1);
        for (let p = 0; p < passes && rim.length; p++) {
            const now = rim, colors = new Float64Array(now.length * 3);
            for (let i = 0; i < now.length; i++) {
                const o = now[i], x = o % size, y = (o - x) / size;
                let r = 0, g = 0, b = 0, n = 0;
                if (x + 1 < size && filled[o + 1]) { const q = (o + 1) * 4; r += data[q]; g += data[q + 1]; b += data[q + 2]; n++; }
                if (x > 0 && filled[o - 1]) { const q = (o - 1) * 4; r += data[q]; g += data[q + 1]; b += data[q + 2]; n++; }
                if (y + 1 < size && filled[o + size]) { const q = (o + size) * 4; r += data[q]; g += data[q + 1]; b += data[q + 2]; n++; }
                if (y > 0 && filled[o - size]) { const q = (o - size) * 4; r += data[q]; g += data[q + 1]; b += data[q + 2]; n++; }
                colors[i * 3] = r / n; colors[i * 3 + 1] = g / n; colors[i * 3 + 2] = b / n;
            }
            for (let i = 0; i < now.length; i++) { const o = now[i]; data[o * 4] = colors[i * 3]; data[o * 4 + 1] = colors[i * 3 + 1]; data[o * 4 + 2] = colors[i * 3 + 2]; data[o * 4 + 3] = 255; filled[o] = 1; }
            rim = [];
            for (let i = 0; i < now.length; i++) { const o = now[i], x = o % size; touch(o, x, (o - x) / size, p + 2); }
        }
    }

    // ── footwear ──────────────────────────────────────────────────────────
    const mix3 = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
    const scale3 = (a, k) => [a[0] * k, a[1] * k, a[2] * k];
    const band = (x, c, w) => Math.abs(x - c) < w;
    const stitch = (along, period) => fract(along / period) < 0.55;

    /**
     * A pair of shoes' picture: painted from where each texel lies on the shoe
     * (its region, how far forward and out on the foot, its height, how far
     * under the collar), so seams, stitches, laces and the sole's edge land in
     * place on every style. `t`: RRCharacterOutfit's shoe template; `look`:
     * { kind, color, color2, trim, material, laces }.
     */
    function shoePicture(t, look, size) {
        const W = size || 512, Hh = W;
        // On helper threads where there are some, each a band of rows (every triangle, in order, on the rows it owns:
        // the same texels to the byte); else here.
        let data = null, filled = null;
        const Threads = W >= 1024 && typeof __filename !== 'undefined' ? helperThreads() : null, n = Threads ? Threads.count() : 0;
        if (n >= 2) {
            const shared = [Threads.shared(W * Hh * 4), Threads.shared(W * Hh)], id = idOf(t.paint), band = Math.ceil(Hh / n);
            const touched = [];
            let ok = false;
            try {
                ok = Threads.run(__filename, 'shoeRows', (k, memo) => {
                    const j0 = k * band, j1 = Math.min(Hh, j0 + band);
                    if (j0 >= j1) return null;
                    const job = { id, paint: memo.shoe === id ? null : t.paint, look, W, j0, j1 };
                    touched.push([memo, memo.shoe]);
                    memo.shoe = id;
                    return job;
                }, shared);
            } catch (e) {
                for (const [memo, prev] of touched) memo.shoe = prev;
                ok = false;
            }
            if (!ok) { for (const [memo, prev] of touched) memo.shoe = prev; }
            if (ok) { data = new Uint8Array(new Uint8Array(shared[0], 0, W * Hh * 4)); filled = new Uint8Array(new Uint8Array(shared[1], 0, W * Hh)); }
        }
        if (!data) { data = new Uint8Array(W * Hh * 4); filled = new Uint8Array(W * Hh); shoeTexels(t.paint, look, W, data, filled, 0, Hh); }
        const c1 = Outfit.linear(look.color);
        dilate(data, filled, W, 4);
        for (let o = 0; o < W * Hh; o++) if (!filled[o]) { data[o * 4] = toByte(c1[0]); data[o * 4 + 1] = toByte(c1[1]); data[o * 4 + 2] = toByte(c1[2]); data[o * 4 + 3] = 255; }
        return { width: W, height: Hh, data };
    }
    /** A shoe picture's texels on rows j0 to j1 (see shoePicture). */
    function shoeTexels(tp, look, W, data, filled, j0, j1) {
        const Hh = W;
        const A = tp.attrs, U = tp.uvs, I = tp.index;
        const c1 = Outfit.linear(look.color), c2 = Outfit.linear(look.color2 || look.color), trim = Outfit.linear(look.trim || look.color2 || look.color);
        const kind = look.kind || 'dress';
        const metal = look.material === 'metal' || look.material === 'gold';
        const hasWear = !!(look.wear > 0 && Wear);
        const pt = { f: 0, fm: 0, l: 0, y: 0, row: 0, col: 0, below: 0, ring: 0, depth: 0, k: 0, region: '' };
        const paint = (p, tx, ty) => {
            const grain = metal ? 0.95 + 0.07 * noise(tx * 0.08, ty * 1.6) : 0.9 + 0.08 * noise(tx * 0.9, ty * 0.9) + 0.05 * noise(tx * 0.12, ty * 0.12);
            let rgb;
            if (p.region === 'lining') rgb = kind === 'sneaker' ? scale3(c2, 0.55) : scale3(c1, 0.55);
            else if (p.region === 'roll') rgb = kind === 'sneaker' ? c2 : kind === 'boot' && look.trim ? trim : scale3(c1, 0.82);
            else if (p.region === 'bed') {
                const worn = Math.exp(-((p.f - 0.2) ** 2) / 0.01) + Math.exp(-((p.f - 0.7) ** 2) / 0.012);
                rgb = scale3(mix3(c1, [0.6, 0.45, 0.3], 0.25), 1.15 - 0.2 * Math.min(1, worn));
            } else if (p.region === 'sole' || p.region === 'tread') rgb = soleColor(p, kind, c1, c2, trim, metal);
            else rgb = upperColor(p, kind, c1, c2, trim, metal, tx, look);
            const k = p.region === 'tread' ? 0.85 : grain;
            return hasWear ? Wear.shoe(scale3(rgb, k), p, look) : scale3(rgb, k);
        };
        for (let tI = 0; tI < I.length; tI += 3) {
            const c0 = I[tI], c1i = I[tI + 1], c2i = I[tI + 2];
            const px0 = U[c0 * 2] * W, px1 = U[c1i * 2] * W, px2 = U[c2i * 2] * W;
            const py0 = U[c0 * 2 + 1] * Hh, py1 = U[c1i * 2 + 1] * Hh, py2 = U[c2i * 2 + 1] * Hh;
            const area = (px1 - px0) * (py2 - py0) - (px2 - px0) * (py1 - py0);
            if (Math.abs(area) < 1e-9) continue;
            const invArea = 1 / area;
            const minPx = px0 < px1 ? (px0 < px2 ? px0 : px2) : (px1 < px2 ? px1 : px2);
            const maxPx = px0 > px1 ? (px0 > px2 ? px0 : px2) : (px1 > px2 ? px1 : px2);
            const minPy = py0 < py1 ? (py0 < py2 ? py0 : py2) : (py1 < py2 ? py1 : py2);
            const maxPy = py0 > py1 ? (py0 > py2 ? py0 : py2) : (py1 > py2 ? py1 : py2);
            const x0 = Math.max(0, Math.floor(minPx) - 1), x1 = Math.min(W - 1, Math.ceil(maxPx) + 1);
            const y0 = Math.max(j0, Math.floor(minPy) - 1), y1 = Math.min(j1 - 1, Hh - 1, Math.ceil(maxPy) + 1);
            if (y0 > y1) continue;
            const tol = -0.75 / Math.sqrt(Math.abs(area));
            const a = A[c0], b = A[c1i], d = A[c2i];
            const af = a.f || 0, bf = b.f || 0, df = d.f || 0;
            const afm = a.fm || 0, bfm = b.fm || 0, dfm = d.fm || 0;
            const al = a.l || 0, bl = b.l || 0, dl = d.l || 0;
            const ay = a.y || 0, by = b.y || 0, dy = d.y || 0;
            const arow = a.row || 0, brow = b.row || 0, drow = d.row || 0;
            const acol = a.col || 0, bcol = b.col || 0, dcol = d.col || 0;
            const abel = a.below || 0, bbel = b.below || 0, dbel = d.below || 0;
            const aring = a.ring || 0, bring = b.ring || 0, dring = d.ring || 0;
            const adep = a.depth || 0, bdep = b.depth || 0, ddep = d.depth || 0;
            const ak = a.k || 0, bk = b.k || 0, dk = d.k || 0;
            const regA = a.region, regB = b.region, regD = d.region, mixReg = regA !== regB || regA !== regD;
            for (let y = y0; y <= y1; y++) {
                const cy = y + 0.5, rowOff = y * W;
                for (let x = x0; x <= x1; x++) {
                    const cx = x + 0.5;
                    let w0 = ((px1 - cx) * (py2 - cy) - (px2 - cx) * (py1 - cy)) * invArea;
                    if (w0 < tol) continue;
                    let w1 = ((px2 - cx) * (py0 - cy) - (px0 - cx) * (py2 - cy)) * invArea;
                    if (w1 < tol) continue;
                    let w2 = 1 - w0 - w1;
                    if (w2 < tol) continue;
                    const o = rowOff + x;
                    if (filled[o] === 2) continue;
                    const inside = w0 >= 0 && w1 >= 0 && w2 >= 0;
                    if (!inside) {
                        if (w0 < 0) w0 = 0; if (w1 < 0) w1 = 0; if (w2 < 0) w2 = 0;
                        const invWs = 1 / (w0 + w1 + w2); w0 *= invWs; w1 *= invWs; w2 *= invWs;
                    }
                    pt.f = af * w0 + bf * w1 + df * w2;
                    pt.fm = afm * w0 + bfm * w1 + dfm * w2;
                    pt.l = al * w0 + bl * w1 + dl * w2;
                    pt.y = ay * w0 + by * w1 + dy * w2;
                    pt.row = arow * w0 + brow * w1 + drow * w2;
                    pt.col = acol * w0 + bcol * w1 + dcol * w2;
                    pt.below = abel * w0 + bbel * w1 + dbel * w2;
                    pt.ring = aring * w0 + bring * w1 + dring * w2;
                    pt.depth = adep * w0 + bdep * w1 + ddep * w2;
                    pt.k = ak * w0 + bk * w1 + dk * w2;
                    pt.region = regA;
                    let rgb = paint(pt, x, y);
                    if (mixReg) {
                        pt.region = regB; const B = paint(pt, x, y);
                        pt.region = regD; const D = paint(pt, x, y);
                        rgb = [rgb[0] * w0 + B[0] * w1 + D[0] * w2, rgb[1] * w0 + B[1] * w1 + D[1] * w2, rgb[2] * w0 + B[2] * w1 + D[2] * w2];
                    }
                    const o4 = o * 4;
                    data[o4] = toByte(rgb[0]); data[o4 + 1] = toByte(rgb[1]); data[o4 + 2] = toByte(rgb[2]); data[o4 + 3] = 255;
                    filled[o] = inside ? 2 : 1;
                }
            }
        }
    }

    /** The sole's edge and tread by style: a stacked heel, a sneaker's white midsole over a dark outsole, a mag boot's glowing band. */
    function soleColor(p, kind, c1, c2, trim, metal) {
        if (p.region === 'tread') {
            const base = kind === 'sneaker' ? [0.05, 0.05, 0.055] : kind === 'mag' ? [0.03, 0.03, 0.035] : kind === 'sandal' ? scale3(c1, 0.55) : [0.03, 0.025, 0.02];
            return base;
        }
        const d = p.depth;
        if (kind === 'sneaker') {
            // Midsole white with a line moulded round it, the outsole dark beneath.
            if (d > 0.78) return [0.05, 0.05, 0.055];
            if (band(d, 0.5, 0.035)) return scale3(trim, 0.75);
            return mix3(trim, [0.9, 0.9, 0.88], 0.5);
        }
        if (kind === 'mag') {
            if (band(d, 0.45, 0.09)) return scale3(c2, 1.6);
            return [0.05, 0.055, 0.06];
        }
        if (kind === 'sabaton') return scale3(c1, 0.45);
        if (kind === 'sandal') return d < 0.1 ? scale3(c1, 0.8) : scale3(c1, 0.5 + 0.1 * (fract(d * 3) < 0.5 ? 1 : 0));
        // Leather: the welt's stitched top, a dark edge, a stacked heel at the back.
        const edge = [0.035, 0.026, 0.02];
        if (p.ring < 1.2) return stitch(p.col * 6, 1) && p.ring > 0.55 && p.ring < 0.85 ? [0.24, 0.19, 0.13] : scale3(edge, 1.3);
        if (p.f < 0.25 && kind !== 'sabaton') return scale3(edge, fract(d * 4) < 0.15 ? 0.6 : 1.5);
        return edge;
    }

    /** The upper by style: seams, stitching, a toe cap, laces over the instep, a sneaker's stripe and heel tab. */
    function upperColor(p, kind, c1, c2, trim, metal, tx, look) {
        const below = p.below, side = Math.abs(p.l), f = p.f, y = p.y;
        let rgb = c1;
        if (metal) {
            // Plates: a dark groove where each lame overlaps the next, rivets along it.
            if (kind === 'sabaton' || kind === 'mag') {
                // Each plate darkest where it tucks under the next, catching the light along its own edge.
                const lames = look.lames || (kind === 'sabaton' ? 2 : 3), r = (p.row - 3) / lames;
                if (p.row > 3) {
                    const q = fract(r);
                    if (q < 0.05) return scale3(c1, 0.3);
                    const rivet = Math.hypot((fract(p.col / 2.5) - 0.5) * 2.5, (q - 0.16) * 9);
                    if (kind === 'sabaton' && rivet < 0.35) return scale3(c1, 1.45 - rivet);
                    return scale3(c1, 0.78 + 0.32 * smoothstep(0.05, 0.14, q) - 0.18 * smoothstep(0.6, 1, q));
                }
            }
            if (kind === 'mag' && band(y, 0.035, 0.002)) return scale3(c2, 1.6);
            if (y < 0.004) return scale3(c1, 0.6);
            return scale3(rgb, 0.92 + 0.12 * smoothstep(0.6, 0.95, f));
        }
        // The collar: a binding, its stitching just under it.
        if (below >= 0 && below < 0.18) return kind === 'sneaker' ? c2 : scale3(look.trim ? trim : c1, 0.75);
        if (below > 0.32 && below < 0.42 && stitch(p.col, 0.45)) return mix3(c1, [0.8, 0.74, 0.62], 0.28);
        // Where the upper is stitched to the sole.
        if (y > 0.004 && y < 0.006 && stitch(p.col, 0.4)) return mix3(c1, [0.8, 0.74, 0.62], kind === 'sneaker' ? 0.15 : 0.28);
        if (y < 0.004) rgb = scale3(c1, 0.75);
        const laces = look.laces;
        if (kind === 'sneaker') {
            // Canvas: a fine weave.
            const weave = fract(tx / 2) < 0.5 ? 0.96 : 1.04;
            rgb = scale3(rgb, weave);
            if (f > 0.86 && y < 0.032) rgb = trim;
            // A stripe sweeping back along each side.
            const yc = 0.018 + 0.026 * (1 - f), along = smoothstep(0.22, 0.32, f) * (1 - smoothstep(0.68, 0.78, f));
            if (side > 0.02 && along > 0 && Math.abs(y - yc) < 0.006 * along + 0.0005) rgb = c2;
            // A heel tab behind.
            if (f < 0.07 && below < 1.2) rgb = c2;
        } else if (kind === 'dress' || kind === 'boot') {
            // A toe cap with a perforated seam, polished lighter toward the toe.
            const cap = 0.79 + 0.05 * Math.max(0, 1 - (side / 0.04) ** 2);
            if (band(f, cap, 0.004) && y > 0.01) return scale3(c1, 0.6);
            if (kind === 'dress' && band(f, cap - 0.02, 0.0045) && fract(p.col * 1.5) < 0.4) return scale3(c1, 0.45);
            rgb = scale3(rgb, 1 + 0.18 * smoothstep(0.75, 0.97, f));
            // The quarter's seam, from under the collar down toward the welt.
            if (band(f, 0.42 - y * 1.2, 0.0035) && side > 0.015 && y > 0.01 && below > 0.5) return scale3(c1, 0.62);
            // A boot's seam up the back.
            if (kind === 'boot' && p.fm < 0 && side < 0.003 && y > 0.05) return scale3(c1, 0.6);
        }
        if (laces) {
            // Over the instep: a tongue, two rows of eyelets and the laces crossed between them.
            const front = p.fm > 0 && f < 0.78;
            const yMin = kind === 'boot' ? 0.045 : 0.04;
            if (front && side < 0.019 && y > yMin && below > -0.5) {
                const tongue = kind === 'sneaker' ? scale3(c1, 0.9) : scale3(c1, 0.85);
                const step = kind==='boot'?.019:.011, at = p.y / step + p.fm * 5;
                // Eyelets: small metal rings, dark inside.
                const er = Math.hypot((side - 0.0145) / 0.0022, (fract(at) - 0.15) / 0.22);
                if (er < 1) return er < 0.55 ? [0.02, 0.02, 0.02] : kind === 'sneaker' ? scale3(c1, 0.8) : [0.32, 0.3, 0.26];
                const L = Math.abs(2 * fract(at) - 1) * 0.0145;
                const lace = Math.min(Math.abs(side - L), Math.abs(side + L - 0.029));
                const laceColor = look.laceColor || (kind === 'sneaker' ? mix3(c2, [0.9, 0.9, 0.88], 0.35) : [0.16, 0.11, 0.07]);
                if (lace < 0.0016 && side < 0.0135) return scale3(laceColor, 0.75 + 0.4 * (1 - lace / 0.0016));
                // The laces' shadow on the tongue under them.
                if (lace < 0.0026 && side < 0.0135) return scale3(tongue, 0.6);
                if (side < 0.0115) return tongue;
            }
        }
        return rgb;
    }

    /**
     * A belt's picture: its leather (or cloth) with stitching along both
     * edges, a buckle and its holes at the front. u runs round the belt from
     * behind, v across it (the outer face is the first half).
     */
    function beltPicture(look, size) {
        const W = size || 1024, H = 64, data = new Uint8Array(W * H * 4);
        const c1 = Outfit.linear(look.color), metal = Outfit.linear(look.buckle || '#b89a5a');
        const cloth = look.material === 'cloth' || look.material === 'silk';
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
            const u = (x + 0.5) / W, v = (y + 0.5) / H, o = (y * W + x) * 4;
            // Across the outer face: 0 at the bottom edge, 1 at the top.
            const across = v / (2 / 7);
            let rgb = c1, k = cloth ? 0.92 + 0.08 * noise(x * 0.9, y * 2.5) + 0.04 * Math.sin(across * 18) : 0.9 + 0.1 * noise(x * 0.8, y * 0.8);
            if (across <= 1.02) {
                const du = Math.abs(u - 0.5);
                if (!cloth && (Math.abs(across - 0.12) < 0.035 || Math.abs(across - 0.88) < 0.035) && fract(x / 4) < 0.6) k *= 1.35;
                // The buckle: a frame round a bar, the tongue's end in the middle.
                if (!look.physicalBuckle && du < 0.022 && across > 0.02 && across < 0.98) {
                    const frame = du > 0.016 || across < 0.16 || across > 0.84;
                    if (frame) { rgb = metal; k = 1.05 + 0.15 * (1 - across); }
                    else if (du < 0.004) { rgb = metal; k = 0.9; }
                    else k *= 0.7;
                }
                // Holes past the buckle.
                if (!cloth && u > 0.53 && u < 0.6 && Math.abs(across - 0.5) < 0.12 && fract((u - 0.53) / 0.014) < 0.3) k *= 0.25;
            } else k *= 0.7;
            data[o] = toByte(rgb[0] * k); data[o + 1] = toByte(rgb[1] * k); data[o + 2] = toByte(rgb[2] * k); data[o + 3] = 255;
        }
        return { width: W, height: H, data };
    }

    /**
     * A helmet's picture, by where each texel lies on the shell: its height
     * against the eyes' and its direction round the head. A rim at the
     * bottom, a great helm's eye slit, ridge and breaths, a visor helmet's
     * seam round its window. `t`: RRCharacterOutfit's helmet template;
     * `look`: { color, trim, material, kind }.
     */
    function helmPicture(t, look, size) {
        const W = size || 256, H = W, data = new Uint8Array(W * H * 4);
        const c1 = Outfit.linear(look.color), trim = Outfit.linear(look.trim || look.color);
        const G = t.grid.G, C = t.cols + 1, rows = t.rows, eyeY = t.grid.eyeY;
        const rowY = Array.from({ length: rows }, (_, r) => G[(r * C) * 3 + 1]);
        const metal = look.material === 'metal' || look.material === 'gold';
        const w = t.style.window;
        for (let y = 0; y < H; y++) {
            const fr = (y + 0.5) / H * (rows - 1), r0 = Math.min(rows - 2, Math.floor(fr)), height = rowY[r0] + (rowY[r0 + 1] - rowY[r0]) * (fr - r0);
            const dy = height - eyeY, fromRim = height - rowY[0];
            for (let x = 0; x < W; x++) {
                const a = ((x + 0.5) / W) * Math.PI * 2 - Math.PI, o = (y * W + x) * 4, aa = Math.abs(a);
                let rgb = c1, k = metal ? 0.94 + 0.08 * noise(x * 0.1, y * 2) : 0.95 + 0.05 * noise(x * 0.5, y * 0.5);
                // The rim, turned and riveted.
                if (fromRim < 0.012) { rgb = trim; k *= fromRim < 0.004 ? 0.8 : 1.08; if (metal && fromRim > 0.006 && fromRim < 0.009 && fract(a * 7) < 0.15) k *= 1.4; }
                if (t.style.slit) {
                    if (aa < 1.05 && dy > -0.005 && dy < 0.006) k *= 0.05;
                    else if (aa < 1.1 && (Math.abs(dy + 0.0065) < 0.0015 || Math.abs(dy - 0.0075) < 0.0015)) k *= 1.25;
                    if (aa < 0.05 && dy < -0.006) k *= 0.75;
                    if (a > 0.25 && a < 0.85 && dy < -0.025 && dy > -0.07 && fract(a * 14) < 0.35 && fract(dy * 90) < 0.35) k *= 0.08;
                }
                if (w && !w.open) {
                    const mid = (w.high + w.low) / 2, half = (w.high - w.low) / 2;
                    const inside = 1 - Math.pow(Math.pow(aa / w.half, 4) + Math.pow(Math.abs(dy - mid) / half, 4), 0.25);
                    // A seam round the window, the shell's edge darker against the visor.
                    if (inside > -0.12 && inside < 0.08) { rgb = trim; k *= inside > -0.03 ? 0.6 : 1; }
                }
                if (w && w.open) {
                    const mid = (w.high + w.low) / 2, half = (w.high - w.low) / 2;
                    const inside = 1 - Math.pow(Math.pow(aa / w.half, 4) + Math.pow(Math.abs(dy - mid) / half, 4), 0.25);
                    if (inside > -0.1) { rgb = trim; k *= 1.05; }
                }
                // A ridge over the crown, front to back.
                if (aa < 0.05 || aa > Math.PI - 0.05) if (dy > 0.06) k *= 1.15;
                data[o] = toByte(rgb[0] * k); data[o + 1] = toByte(rgb[1] * k); data[o + 2] = toByte(rgb[2] * k); data[o + 3] = 255;
            }
        }
        return { width: W, height: H, data };
    }

    /** Pauldron plates' picture: v runs down the plates in turn; each plate's lower edge trimmed, rivets along its top. */
    function platePicture(look, plates, size) {
        const W = size || 256, H = W, data = new Uint8Array(W * H * 4);
        const c1 = Outfit.linear(look.color), trim = Outfit.linear(look.trim || look.color);
        for (let y = 0; y < H; y++) {
            const f = (y + 0.5) / H * plates, q = f - Math.floor(f);
            for (let x = 0; x < W; x++) {
                const u = (x + 0.5) / W, o = (y * W + x) * 4;
                let rgb = c1, k = 0.94 + 0.08 * noise(x * 0.08, y * 1.5);
                // Lighter where each plate bulges, darker toward where it tucks under.
                k *= 0.85 + 0.25 * Math.sin(q * Math.PI);
                if (q > 0.86) { rgb = trim; k = q > 0.95 ? 0.75 : 1.1; }
                if (q < 0.14 && q > 0.05 && Math.abs(fract(u * 6) - 0.5) < 0.06) k *= 1.5;
                if (u < 0.03 || u > 0.97) { rgb = trim; k *= 0.95; }
                data[o] = toByte(rgb[0] * k); data[o + 1] = toByte(rgb[1] * k); data[o + 2] = toByte(rgb[2] * k); data[o + 3] = 255;
            }
        }
        return { width: W, height: H, data };
    }

    const api = { build, layout, apply, charts, edgeField, shade, noise, shoePicture, beltPicture, helmPicture, platePicture, threadTasks };
    root.RRCharacterAtlas = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
