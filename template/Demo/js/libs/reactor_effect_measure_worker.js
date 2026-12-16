// Read effect coverage away from the game's update/render thread.
let canvas, context;

function downsampleMaxAlpha(src, srcW, srcH, dstW, dstH) {
    const out = new Uint8ClampedArray(dstW * dstH * 4);
    if (!(srcW > 0 && srcH > 0 && dstW > 0 && dstH > 0) || !src || src.length < srcW * srcH * 4) return out;
    for (let dy = 0; dy < dstH; dy++) {
        const top0 = Math.floor(dy * srcH / dstH);
        const top1 = Math.max(top0 + 1, Math.min(srcH, Math.floor((dy + 1) * srcH / dstH)));
        const gy0 = Math.max(0, srcH - top1);
        const gy1 = Math.min(srcH, srcH - top0);
        for (let dx = 0; dx < dstW; dx++) {
            const sx0 = Math.floor(dx * srcW / dstW);
            const sx1 = Math.max(sx0 + 1, Math.min(srcW, Math.floor((dx + 1) * srcW / dstW)));
            let maxA = 0;
            for (let gy = gy0; gy < gy1 && maxA < 255; gy++) {
                const rowBase = gy * srcW * 4 + 3;
                for (let sx = sx0; sx < sx1; sx++) {
                    const a = src[rowBase + sx * 4];
                    if (a > maxA) { maxA = a; if (maxA >= 255) break; }
                }
            }
            out[(dy * dstW + dx) * 4 + 3] = maxA;
        }
    }
    return out;
}

self.onmessage = ({ data: job }) => {
    try {
        if (job.pixels) {
            const pixels = downsampleMaxAlpha(job.pixels, job.sourceWidth, job.sourceHeight, job.width, job.height);
            self.postMessage({ id: job.id, pixels }, [pixels.buffer]);
            return;
        }
        canvas ||= new OffscreenCanvas(1, 1);
        if (canvas.width !== job.width || canvas.height !== job.height) {
            canvas.width = job.width; canvas.height = job.height;
        }
        context ||= canvas.getContext('2d', { willReadFrequently: true });
        context.clearRect(0, 0, job.width, job.height);
        context.drawImage(job.bitmap, 0, 0, job.width, job.height);
        job.bitmap.close();
        const pixels = context.getImageData(0, 0, job.width, job.height).data;
        self.postMessage({ id: job.id, pixels }, [pixels.buffer]);
    } catch (error) {
        job.bitmap?.close();
        self.postMessage({ id: job.id, error: String(error?.message || error) });
    }
};
