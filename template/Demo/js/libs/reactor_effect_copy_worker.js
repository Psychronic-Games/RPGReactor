// Reads an effect's picture back away from the game's update/render thread (Reactor3D.EffectCopy).
let canvas, context;

self.onmessage = ({ data: job }) => {
    // A buffer the game has sent to the graphics card comes back here to be let go of, off its thread.
    if (job.done) return;
    try {
        const { bitmap } = job, w = bitmap.width, h = bitmap.height;
        canvas ||= new OffscreenCanvas(1, 1);
        if (canvas.width < w || canvas.height < h) {
            canvas.width = Math.max(canvas.width, w); canvas.height = Math.max(canvas.height, h);
        }
        context ||= canvas.getContext('2d', { willReadFrequently: true });
        context.setTransform(1, 0, 0, 1, 0, 0);
        context.clearRect(0, 0, w, h);
        // Bottom row first, as the texture holds it.
        context.setTransform(1, 0, 0, -1, 0, h);
        context.drawImage(bitmap, 0, 0, w, h);
        bitmap.close();
        const image = context.getImageData(0, 0, w, h).data, all = new Uint32Array(image.buffer);
        // Only the lit part goes back: an attack's picture is the whole screen, mostly empty.
        let x0 = w, x1 = -1, y0 = h, y1 = -1;
        for (let y = 0; y < h; y++) {
            const row = y * w;
            let x = 0;
            while (x < w && all[row + x] === 0) x++;
            if (x === w) continue;
            let last = w - 1;
            while (all[row + last] === 0) last--;
            if (x < x0) x0 = x;
            if (last > x1) x1 = last;
            if (y < y0) y0 = y;
            y1 = y;
        }
        if (x1 < 0) { self.postMessage({ id: job.id, empty: true }); return; }
        // A clear pixel each side (within the picture), and a clear row and column past it, where its edge is blended.
        x0 = Math.max(0, x0 - 1); y0 = Math.max(0, y0 - 1); x1 = Math.min(w - 1, x1 + 1); y1 = Math.min(h - 1, y1 + 1);
        const lit = { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
        const width = Math.min(job.width, lit.w + 1), height = Math.min(job.height, lit.h + 1), part = new Uint32Array(width * height);
        for (let y = 0; y < lit.h; y++) part.set(all.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + lit.w), y * width);
        self.postMessage({ id: job.id, lit, width, height, pixels: part }, [part.buffer]);
    } catch (error) {
        job.bitmap?.close();
        self.postMessage({ id: job.id, error: String(error?.message || error) });
    }
};
