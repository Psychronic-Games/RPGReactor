/**
 * RRImageTo3D - Instant Image-to-3D Quick Sculpt for Forge › 3D Assembly Builder.
 *
 * Converts any PNG/JPG/WebP emblem, badge, panel, icon, or silhouette into a
 * solid, vertex-colored 3D mesh (Inflated 3D Relief, Beveled Extruded Cutout,
 * or 360° Lathe Revolve) with automatic alpha or corner flood-fill cutout.
 */
(function(root) {
    'use strict';

    const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
    const round4 = v => Math.round(v * 10000) / 10000;

    /**
     * Build a foreground mask from RGBA pixels. If the image already has
     * transparency, uses alpha; otherwise performs corner flood-fill background
     * removal using perceptual color tolerance.
     */
    function extractMask(rgba, w, h, tolerance) {
        const n = w * h;
        const mask = new Uint8Array(n);
        let transparentCount = 0;
        for (let i = 0; i < n; i++) if (rgba[i * 4 + 3] < 200) transparentCount++;

        if (transparentCount > n * 0.02) {
            for (let i = 0; i < n; i++) mask[i] = rgba[i * 4 + 3] >= 96 ? 1 : 0;
            return mask;
        }

        // Sample average of 4 corners as background reference
        const corners = [0, w - 1, (h - 1) * w, h * w - 1];
        let br = 0, bg = 0, bb = 0;
        for (const c of corners) { br += rgba[c * 4]; bg += rgba[c * 4 + 1]; bb += rgba[c * 4 + 2]; }
        br /= 4; bg /= 4; bb /= 4;
        const tol = clamp(Number(tolerance) || 36, 8, 120);
        const tolSq = tol * tol * 3;

        const bgVisited = new Uint8Array(n);
        const queue = new Int32Array(n);
        let head = 0, tail = 0;
        const pushSeed = idx => {
            if (bgVisited[idx]) return;
            const dr = rgba[idx * 4] - br, dg = rgba[idx * 4 + 1] - bg, db = rgba[idx * 4 + 2] - bb;
            if (dr * dr + dg * dg + db * db <= tolSq) {
                bgVisited[idx] = 1;
                queue[tail++] = idx;
            }
        };
        for (let x = 0; x < w; x++) { pushSeed(x); pushSeed((h - 1) * w + x); }
        for (let y = 0; y < h; y++) { pushSeed(y * w); pushSeed(y * w + (w - 1)); }

        while (head < tail) {
            const idx = queue[head++];
            const x = idx % w, y = (idx - x) / w;
            if (x > 0) pushSeed(idx - 1);
            if (x + 1 < w) pushSeed(idx + 1);
            if (y > 0) pushSeed(idx - w);
            if (y + 1 < h) pushSeed(idx + w);
        }

        for (let i = 0; i < n; i++) mask[i] = bgVisited[i] ? 0 : 1;
        return mask;
    }

    /** Compute normalized chamfer distance transform inside foreground mask [0..1]. */
    function distanceField(mask, w, h) {
        const n = w * h;
        const dist = new Float32Array(n);
        const INF = 1e6;
        for (let i = 0; i < n; i++) dist[i] = mask[i] ? INF : 0;
        for (let y = 0; y < h; y++) {
            for (let x = 0; x < w; x++) {
                const i = y * w + x;
                if (!mask[i]) continue;
                let d = dist[i];
                if (x > 0) d = Math.min(d, dist[i - 1] + 1);
                if (y > 0) d = Math.min(d, dist[i - w] + 1);
                if (x > 0 && y > 0) d = Math.min(d, dist[i - w - 1] + 1.414);
                if (x + 1 < w && y > 0) d = Math.min(d, dist[i - w + 1] + 1.414);
                dist[i] = d;
            }
        }
        let maxD = 1;
        for (let y = h - 1; y >= 0; y--) {
            for (let x = w - 1; x >= 0; x--) {
                const i = y * w + x;
                if (!mask[i]) continue;
                let d = dist[i];
                if (x + 1 < w) d = Math.min(d, dist[i + 1] + 1);
                if (y + 1 < h) d = Math.min(d, dist[i + w] + 1);
                if (x + 1 < w && y + 1 < h) d = Math.min(d, dist[i + w + 1] + 1.414);
                if (x > 0 && y + 1 < h) d = Math.min(d, dist[i + w - 1] + 1.414);
                dist[i] = d;
                if (d > maxD) maxD = d;
            }
        }
        for (let i = 0; i < n; i++) dist[i] = dist[i] / maxD;
        return dist;
    }

    function computeSmoothNormals(positions, index) {
        const n = positions.length;
        const N = new Float32Array(n);
        for (let t = 0; t < index.length; t += 3) {
            const a = index[t] * 3, b = index[t + 1] * 3, c = index[t + 2] * 3;
            const e1x = positions[b] - positions[a], e1y = positions[b + 1] - positions[a + 1], e1z = positions[b + 2] - positions[a + 2];
            const e2x = positions[c] - positions[a], e2y = positions[c + 1] - positions[a + 1], e2z = positions[c + 2] - positions[a + 2];
            const nx = e1y * e2z - e1z * e2y, ny = e1z * e2x - e1x * e2z, nz = e1x * e2y - e1y * e2x;
            N[a] += nx; N[a + 1] += ny; N[a + 2] += nz;
            N[b] += nx; N[b + 1] += ny; N[b + 2] += nz;
            N[c] += nx; N[c + 1] += ny; N[c + 2] += nz;
        }
        const out = new Array(n);
        for (let i = 0; i < n; i += 3) {
            const l = Math.hypot(N[i], N[i + 1], N[i + 2]) || 1;
            out[i] = round4(N[i] / l); out[i + 1] = round4(N[i + 1] / l); out[i + 2] = round4(N[i + 2] / l);
        }
        return out;
    }

    /**
     * Quick Sculpt: convert RGBA pixel buffer (w × h) into a solid, centered,
     * outward-facing vertex-colored 3D meshData!
     * `mode`: 'relief' (pillowed 3D inflation), 'extrude' (beveled solid cutout), 'lathe' (360° revolve).
     */
    function quickSculpt(rgba, w, h, options) {
        const opt = options || {};
        const mode = opt.mode || 'relief';
        const depth = clamp(Number(opt.depth) || 0.34, 0.08, 0.85);
        const mask = extractMask(rgba, w, h, opt.tolerance ?? 36);

        // Find tight foreground bounding box
        let x0 = w, x1 = -1, y0 = h, y1 = -1;
        for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
            if (mask[y * w + x]) {
                if (x < x0) x0 = x; if (x > x1) x1 = x;
                if (y < y0) y0 = y; if (y > y1) y1 = y;
            }
        }
        if (x1 <= x0 || y1 <= y0) throw new Error('No foreground object detected in image');

        const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
        const maxSide = Math.max(bw, bh);

        if (mode === 'lathe') {
            // 360° revolved mesh using the silhouette width at each row + image colors
            const rows = 28, segs = 28;
            const positions = [], uvs = [], colors = [], index = [];
            for (let r = 0; r <= rows; r++) {
                const v = r / rows;
                const py = Math.min(y1, y0 + Math.floor(v * (bh - 1)));
                let lx = -1, rx = -1;
                for (let x = x0; x <= x1; x++) {
                    if (mask[py * w + x]) { if (lx < 0) lx = x; rx = x; }
                }
                const rad = (r === 0 || r === rows || lx < 0) ? 0.004 : Math.max(0.015, ((rx - lx + 1) * 0.5) / maxSide);
                const yy = (0.5 - v) * (bh / maxSide);
                for (let s = 0; s < segs; s++) {
                    const a = (s / segs) * Math.PI * 2;
                    const u = (Math.cos(a) * 0.5 + 0.5);
                    const sx = lx >= 0 ? Math.round(lx + u * Math.max(0, rx - lx)) : Math.round((x0 + x1) * 0.5);
                    const pIdx = (py * w + clamp(sx, 0, w - 1)) * 4;
                    positions.push(round4(Math.cos(a) * rad), round4(yy), round4(Math.sin(a) * rad));
                    uvs.push(round4(s / segs), round4(v));
                    colors.push(round4(rgba[pIdx] / 255), round4(rgba[pIdx + 1] / 255), round4(rgba[pIdx + 2] / 255));
                }
            }
            for (let r = 0; r < rows; r++) {
                for (let s = 0; s < segs; s++) {
                    const s2 = (s + 1) % segs;
                    const a = r * segs + s, b = r * segs + s2;
                    const c = (r + 1) * segs + s2, d = (r + 1) * segs + s;
                    index.push(a, c, b, a, d, c);
                }
            }
            const normals = computeSmoothNormals(positions, index);
            return { positions, normals, uvs, colors, index, originalSize: [1, round4(bh / maxSide), 1] };
        }

        // Relief or Extrude mode: build double-sided smooth height-inflated mesh with stitched rim
        const dist = distanceField(mask, w, h);
        const gridN = clamp(Number(opt.resolution) || 44, 18, 64);
        const gx = Math.max(8, Math.round(gridN * (bw / maxSide)));
        const gy = Math.max(8, Math.round(gridN * (bh / maxSide)));

        const cellSolid = new Uint8Array(gx * gy);
        const vertFront = new Int32Array((gx + 1) * (gy + 1)).fill(-1);
        const vertBack = new Int32Array((gx + 1) * (gy + 1)).fill(-1);
        const positions = [], uvs = [], colors = [], index = [];

        const sample = (fx, fy) => {
            const px = clamp(Math.round(x0 + fx * (bw - 1)), 0, w - 1);
            const py = clamp(Math.round(y0 + fy * (bh - 1)), 0, h - 1);
            const idx = py * w + px;
            const r = rgba[idx * 4] / 255, g = rgba[idx * 4 + 1] / 255, b = rgba[idx * 4 + 2] / 255;
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            return { m: mask[idx], d: dist[idx], r, g, b, lum };
        };

        for (let cy = 0; cy < gy; cy++) {
            for (let cx = 0; cx < gx; cx++) {
                if (sample((cx + 0.5) / gx, (cy + 0.5) / gy).m) cellSolid[cy * gx + cx] = 1;
            }
        }

        const scaleX = bw / maxSide, scaleY = bh / maxSide;
        const ensureVert = (vx, vy, side) => {
            const key = vy * (gx + 1) + vx;
            const table = side > 0 ? vertFront : vertBack;
            if (table[key] >= 0) return table[key];
            const fx = vx / gx, fy = vy / gy;
            const s = sample(fx, fy);
            // Smooth pillowed inflation for 'relief', crisp beveled slab for 'extrude'
            let zMag;
            if (mode === 'extrude') {
                zMag = (s.m ? (0.35 + 0.65 * Math.min(1, s.d * 3.5)) : 0.14) * depth * 0.5;
            } else {
                const dome = Math.sqrt(Math.max(0.02, Math.sin(Math.min(1, s.d) * Math.PI * 0.5)));
                const lumBoost = 0.85 + s.lum * 0.30;
                zMag = (s.m ? dome * lumBoost : 0.04) * depth * 0.5;
            }
            const id = positions.length / 3;
            positions.push(round4((fx - 0.5) * scaleX), round4((0.5 - fy) * scaleY), round4(side * zMag));
            uvs.push(round4(fx), round4(fy));
            colors.push(round4(s.r), round4(s.g), round4(s.b));
            table[key] = id;
            return id;
        };

        for (let cy = 0; cy < gy; cy++) {
            for (let cx = 0; cx < gx; cx++) {
                if (!cellSolid[cy * gx + cx]) continue;
                // Front face (+Z)
                const f00 = ensureVert(cx, cy, 1), f10 = ensureVert(cx + 1, cy, 1);
                const f11 = ensureVert(cx + 1, cy + 1, 1), f01 = ensureVert(cx, cy + 1, 1);
                index.push(f00, f01, f11, f00, f11, f10);
                // Back face (-Z)
                const b00 = ensureVert(cx, cy, -1), b10 = ensureVert(cx + 1, cy, -1);
                const b11 = ensureVert(cx + 1, cy + 1, -1), b01 = ensureVert(cx, cy + 1, -1);
                index.push(b00, b11, b01, b00, b10, b11);

                // Stitch silhouette boundary edges between front and back
                if (cy === 0 || !cellSolid[(cy - 1) * gx + cx]) index.push(f00, f10, b10, f00, b10, b00);
                if (cy === gy - 1 || !cellSolid[(cy + 1) * gx + cx]) index.push(f11, f01, b01, f11, b01, b11);
                if (cx === 0 || !cellSolid[cy * gx + (cx - 1)]) index.push(f01, f00, b00, f01, b00, b01);
                if (cx === gx - 1 || !cellSolid[cy * gx + (cx + 1)]) index.push(f10, f11, b11, f10, b11, b10);
            }
        }

        if (!index.length) throw new Error('Image foreground was too small to sculpt');
        const normals = computeSmoothNormals(positions, index);
        return { positions, normals, uvs, colors, index, originalSize: [round4(scaleX), round4(scaleY), round4(depth)] };
    }

    const api = { extractMask, quickSculpt };
    root.RRImageTo3D = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
