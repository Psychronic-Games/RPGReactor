/**
 * AudioExport - a rendered AudioBuffer as a file in one of the formats the
 * game plays: WAV (16-bit PCM, lossless), FLAC (16-bit, lossless and about
 * half the size, written here), MP3 (through lamejs, a bitrate from the
 * quality setting), or OGG (Opus through the browser's own AudioEncoder,
 * packed into an Ogg container here, a bitrate from the quality setting).
 * The Ogg and FLAC writers are pure so they can be tested without a
 * browser; the Opus encoding needs WebCodecs, which NW.js has.
 *
 * A loop ({ start, length } in samples of the buffer) is written where the
 * game reads one: LOOPSTART/LOOPLENGTH comments in FLAC and OGG, a sampler
 * chunk in WAV. MP3 carries none.
 */
(function(root) {
    'use strict';

    const FORMATS = [
        { id: 'wav', label: 'WAV (lossless)', extension: '.wav', mimeType: 'audio/wav', lossy: false },
        { id: 'flac', label: 'FLAC (lossless, smaller)', extension: '.flac', mimeType: 'audio/flac', lossy: false },
        // Named for what is in the file: Opus sound in an Ogg file, not Vorbis.
        { id: 'ogg', label: 'OGG (Opus)', extension: '.ogg', mimeType: 'audio/ogg', lossy: true },
        { id: 'mp3', label: 'MP3', extension: '.mp3', mimeType: 'audio/mpeg', lossy: true }
    ];

    /** The bitrate a 1..10 quality step means, per format (kbps). */
    function bitrateFor(format, quality) {
        const q = Math.max(1, Math.min(10, Math.round(Number(quality) || 7)));
        if (format === 'mp3') return [48, 64, 80, 96, 112, 128, 160, 192, 256, 320][q - 1];
        if (format === 'ogg') return [24, 32, 40, 48, 64, 80, 96, 128, 160, 192][q - 1];
        return 0;
    }

    function channelData(buffer) {
        const channels = Math.max(1, Math.min(2, buffer.numberOfChannels || 1));
        const out = [];
        for (let c = 0; c < channels; c++) out.push(buffer.getChannelData(c));
        return out;
    }

    function toInt16(samples) {
        const out = new Int16Array(samples.length);
        for (let i = 0; i < samples.length; i++) {
            // The browser's decoder reads 16-bit n as n / 32768 below zero and n / 32767 above (measured on a FLAC the
            // editor made): the same scales, rounded, write it out as n again, so a kept track exported again is the
            // same file, sample for sample (cut off, not rounded, about one sample in a hundred came out a step lower).
            const v = Math.max(-1, Math.min(1, samples[i]));
            out[i] = Math.round(v < 0 ? v * 0x8000 : v * 0x7FFF);
        }
        return out;
    }

    /** The loop comments the game reads (RPG Maker's pair), or none. */
    function loopComments(loop) {
        return loop && loop.length > 0 ? [`LOOPSTART=${Math.round(loop.start)}`, `LOOPLENGTH=${Math.round(loop.length)}`] : [];
    }

    /** 16-bit PCM WAV of every channel the buffer has (one or two); a loop as a sampler (smpl) chunk. */
    function encodeWav(buffer, loop) {
        const channels = channelData(buffer), numChannels = channels.length, sampleRate = buffer.sampleRate, numSamples = buffer.length;
        const smpl = loop && loop.length > 0 ? 8 + 60 : 0;
        const blockAlign = numChannels * 2, dataSize = numSamples * blockAlign, totalSize = 44 + dataSize + smpl;
        const ab = new ArrayBuffer(totalSize), view = new DataView(ab);
        let offset = 0;
        const writeStr = s => { for (let i = 0; i < s.length; i++) view.setUint8(offset++, s.charCodeAt(i)); };
        writeStr('RIFF'); view.setUint32(offset, totalSize - 8, true); offset += 4;
        writeStr('WAVE'); writeStr('fmt ');
        view.setUint32(offset, 16, true); offset += 4;
        view.setUint16(offset, 1, true); offset += 2;
        view.setUint16(offset, numChannels, true); offset += 2;
        view.setUint32(offset, sampleRate, true); offset += 4;
        view.setUint32(offset, sampleRate * blockAlign, true); offset += 4;
        view.setUint16(offset, blockAlign, true); offset += 2;
        view.setUint16(offset, 16, true); offset += 2;
        writeStr('data'); view.setUint32(offset, dataSize, true); offset += 4;
        const ints = channels.map(toInt16);
        for (let i = 0; i < numSamples; i++) for (let c = 0; c < numChannels; c++) { view.setInt16(offset, ints[c][i], true); offset += 2; }
        if (smpl) {
            // The game reads the loop's first sample and (start + length) at bytes 44 and 48 of the chunk.
            writeStr('smpl'); view.setUint32(offset, 60, true); offset += 4;
            const at = offset;
            view.setUint32(at + 12, Math.round(1e9 / sampleRate), true); // sample period, ns
            view.setUint32(at + 16, 60, true);                            // MIDI unity note
            view.setUint32(at + 28, 1, true);                             // one loop
            view.setUint32(at + 44, Math.round(loop.start), true);
            view.setUint32(at + 48, Math.round(loop.start + loop.length), true);
            offset += 60;
        }
        return ab;
    }

    // ---- FLAC -------------------------------------------------------------------------------------------
    // A plain encoder: 4096-sample blocks, the best of the fixed predictors (orders 0..4) per channel, the
    // cheapest of left/right, left/side, right/side and mid/side per block, partitioned Rice residuals. It
    // makes files close to `flac -5` (within a few per cent) without a library.

    const FLAC_BLOCK = 4096;

    class BitWriter {
        constructor(size) { this.bytes = new Uint8Array(size || 65536); this.pos = 0; this.acc = 0; this.n = 0; }
        _room(extra) {
            if (this.pos + extra < this.bytes.length) return;
            const grown = new Uint8Array(Math.max(this.bytes.length * 2, this.pos + extra + 1024)); grown.set(this.bytes); this.bytes = grown;
        }
        /** Up to 24 bits at once; more are split. */
        write(value, bits) {
            if (bits > 24) { this.write(Math.floor(value / 0x1000000) & ((1 << (bits - 24)) - 1), bits - 24); this.write(value & 0xFFFFFF, 24); return; }
            if (!bits) return;
            this._room(4);
            this.acc = ((this.acc << bits) | (value & ((1 << bits) - 1))) >>> 0; this.n += bits;
            while (this.n >= 8) { this.n -= 8; this.bytes[this.pos++] = (this.acc >>> this.n) & 0xFF; }
            this.acc &= (1 << this.n) - 1;
        }
        signed(value, bits) { this.write(value < 0 ? value + 2 ** bits : value, bits); }
        /** `q` zero bits and a one. */
        unary(q) {
            while (q >= 16) { this.write(0, 16); q -= 16; }
            this.write(1, q + 1);
        }
        align() { if (this.n) this.write(0, 8 - this.n); }
    }

    const CRC8 = new Uint8Array(256), CRC16 = new Uint16Array(256);
    for (let i = 0; i < 256; i++) {
        let c8 = i; for (let b = 0; b < 8; b++) c8 = (c8 & 0x80 ? (c8 << 1) ^ 0x07 : c8 << 1) & 0xFF; CRC8[i] = c8;
        let c16 = i << 8; for (let b = 0; b < 8; b++) c16 = (c16 & 0x8000 ? (c16 << 1) ^ 0x8005 : c16 << 1) & 0xFFFF; CRC16[i] = c16;
    }
    const crc8 = (bytes, from, to) => { let c = 0; for (let i = from; i < to; i++) c = CRC8[c ^ bytes[i]]; return c; };
    const crc16 = (bytes, from, to) => { let c = 0; for (let i = from; i < to; i++) c = ((c << 8) & 0xFFFF) ^ CRC16[(c >> 8) ^ bytes[i]]; return c; };

    /** Residuals of fixed predictor `order` over x[0..n), the first `order` samples left out. */
    function fixedResidual(x, n, order, out) {
        for (let i = order; i < n; i++) {
            let p;
            if (order === 0) p = 0;
            else if (order === 1) p = x[i - 1];
            else if (order === 2) p = 2 * x[i - 1] - x[i - 2];
            else if (order === 3) p = 3 * x[i - 1] - 3 * x[i - 2] + x[i - 3];
            else p = 4 * x[i - 1] - 6 * x[i - 2] + 4 * x[i - 3] - x[i - 4];
            out[i - order] = x[i] - p;
        }
        return n - order;
    }
    /** The best Rice parameter for zig-zagged residuals summing to `sum` over `count`, and its bits. */
    function riceCost(sum, count) {
        if (!count) return { k: 0, bits: 0 };
        let best = null;
        const guess = Math.max(0, Math.min(14, Math.floor(Math.log2(Math.max(1, sum / count)))));
        for (let k = Math.max(0, guess - 1); k <= Math.min(14, guess + 1); k++) {
            const bits = count * (k + 1) + Math.floor(sum / 2 ** k); // close enough to pick by
            if (!best || bits < best.bits) best = { k, bits };
        }
        return best;
    }
    /** The cheapest partitioning of a residual: { order, ks, bits }. */
    function planResidual(res, count, predictorOrder, blockSize) {
        const zig = new Float64Array(count);
        for (let i = 0; i < count; i++) zig[i] = res[i] >= 0 ? 2 * res[i] : -2 * res[i] - 1;
        let best = null;
        for (let order = 0; order <= 6; order++) {
            const parts = 1 << order;
            if (blockSize % parts || (blockSize >> order) <= predictorOrder) break;
            const ks = [], per = blockSize >> order; let bits = 2 + 4, at = 0;
            for (let p = 0; p < parts; p++) {
                const n = p === 0 ? per - predictorOrder : per;
                let sum = 0; for (let i = 0; i < n; i++) sum += zig[at + i];
                const r = riceCost(sum, n); ks.push(r.k); bits += 4 + r.bits; at += n;
            }
            if (!best || bits < best.bits) best = { order, ks, bits };
        }
        return { ...best, zig };
    }
    /** The cheapest subframe for one channel: { order, plan, bits }. */
    function planSubframe(x, n, bps) {
        let constant = true; for (let i = 1; i < n && constant; i++) constant = x[i] === x[0];
        if (constant) return { constant: true, bits: 8 + bps };
        const res = new Int32Array(n);
        let best = null;
        for (let order = 0; order <= Math.min(4, n - 1); order++) {
            const count = fixedResidual(x, n, order, res);
            const plan = planResidual(res, count, order, n);
            const bits = 8 + order * bps + plan.bits;
            if (!best || bits < best.bits) best = { order, plan, bits, verbatim: false };
        }
        const verbatimBits = 8 + n * bps;
        return best.bits < verbatimBits ? best : { verbatim: true, bits: verbatimBits };
    }
    function writeSubframe(w, x, n, bps, plan) {
        w.write(0, 1);
        if (plan.constant) { w.write(0, 6); w.write(0, 1); w.signed(x[0], bps); return; }
        if (plan.verbatim) { w.write(1, 6); w.write(0, 1); for (let i = 0; i < n; i++) w.signed(x[i], bps); return; }
        w.write(8 | plan.order, 6); w.write(0, 1);
        for (let i = 0; i < plan.order; i++) w.signed(x[i], bps);
        const { order, ks, zig } = plan.plan, per = n >> order;
        w.write(0, 2); w.write(order, 4);
        let at = 0;
        for (let p = 0; p < ks.length; p++) {
            const k = ks[p], count = p === 0 ? per - plan.order : per, scale = 2 ** k;
            w.write(k, 4);
            for (let i = 0; i < count; i++) {
                const u = zig[at + i], q = Math.floor(u / scale);
                w.unary(q); if (k) w.write(u - q * scale, k);
            }
            at += count;
        }
    }
    /** The frame number as FLAC's UTF-8-like code. */
    function writeUtf8(w, v) {
        if (v < 0x80) { w.write(v, 8); return; }
        const bytes = []; let first = 0x80, room = 0x3F;
        while (v > room) { bytes.unshift(0x80 | (v & 0x3F)); v = Math.floor(v / 64); first = (first >> 1) | 0x80; room >>= 1; }
        w.write(first | v, 8); for (const b of bytes) w.write(b, 8);
    }

    /**
     * Album art as a FLAC PICTURE block's body (front cover), the form FLAC stores and Ogg carries base64-encoded in a
     * METADATA_BLOCK_PICTURE comment. `cover`: { bytes: Uint8Array (JPEG or PNG), mime, width, height }.
     */
    function pictureBlock(cover) {
        const enc = new TextEncoder(), mime = enc.encode(cover.mime || 'image/jpeg'), data = cover.bytes;
        const out = new Uint8Array(32 + mime.length + data.length), view = new DataView(out.buffer);
        let at = 0;
        const u32 = v => { view.setUint32(at, v >>> 0, false); at += 4; };
        u32(3); u32(mime.length); out.set(mime, at); at += mime.length;
        u32(0); u32(cover.width || 0); u32(cover.height || 0); u32(24); u32(0);
        u32(data.length); out.set(data, at);
        return out;
    }
    function base64(bytes) {
        if (typeof Buffer !== 'undefined') return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
        let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        return btoa(s);
    }
    /** The comments of an Ogg file: the loop, and the cover when there is one. */
    function oggComments(loop, cover) {
        const list = loopComments(loop);
        if (cover && cover.bytes && cover.bytes.length) list.push('METADATA_BLOCK_PICTURE=' + base64(pictureBlock(cover)));
        return list;
    }
    /**
     * An ID3v2.3 tag put before an MP3's frames: the loop as TXXX frames LOOPSTART and LOOPLENGTH (where the game reads
     * an MP3's loop: WebAudio._readMp3LoopComments) and the cover (APIC). Null with neither.
     */
    function id3Tag(cover, loop) {
        const enc = new TextEncoder(), frames = [];
        const frame = (id, body) => { const f = new Uint8Array(10 + body.length); f.set(enc.encode(id), 0); new DataView(f.buffer).setUint32(4, body.length, false); f.set(body, 10); frames.push(f); };
        for (const text of loopComments(loop)) { const [name, value] = text.split('='); frame('TXXX', new Uint8Array([0, ...enc.encode(name), 0, ...enc.encode(value)])); }
        if (cover && cover.bytes && cover.bytes.length) frames.push(id3Cover(cover).subarray(10));
        if (!frames.length) return null;
        const size = frames.reduce((n, f) => n + f.length, 0), tag = new Uint8Array(10 + size);
        tag.set([0x49, 0x44, 0x33, 3, 0, 0], 0); tag[6] = (size >>> 21) & 0x7f; tag[7] = (size >>> 14) & 0x7f; tag[8] = (size >>> 7) & 0x7f; tag[9] = size & 0x7f;
        let at = 10; for (const f of frames) { tag.set(f, at); at += f.length; }
        return tag;
    }

    /**
     * Samples the decoder puts before the sound of an encoded file, at the buffer's rate: the decoded file matched
     * against the buffer it was made from, on its loudest stretch of the first three seconds (a quiet opening matches
     * anywhere). The editor decodes as the game does (one Chromium). Null when it cannot tell.
     *   Measured 2026-12-13 (a 2 s tone, 48 kHz): MP3 1105 before (lamejs's 576 and the decoder's 529) and 692 of padding
     *   after; Ogg Opus 109 before, its last 109 lost; FLAC none. Loop points that ignore them left a gap at the loop:
     *   37 ms in an MP3 (owner: "a slight silence for a split second" in a saved seamless loop).
     */
    async function decodedOffset(bytes, buffer, most = 4096) {
        if (typeof OfflineAudioContext === 'undefined' || !buffer || buffer.length < 16384) return null;
        let decoded;
        try { decoded = await new OfflineAudioContext(1, 1, buffer.sampleRate).decodeAudioData(bytes.slice(0)); } catch (error) { return null; }
        const ref = buffer.getChannelData(0), got = decoded.getChannelData(0), win = 4096;
        let at = -1, loudest = 1e-6;
        for (let i = most; i + win + most < Math.min(ref.length, buffer.sampleRate * 3 + win); i += 1024) {
            let e = 0; for (let k = 0; k < win; k += 4) e += ref[i + k] * ref[i + k];
            if (e > loudest) { loudest = e; at = i; }
        }
        if (at < 0) return null;
        let lag = null, best = Infinity;
        for (let l = -most; l <= most; l++) {
            if (at + l < 0 || at + l + win > got.length) continue;
            let e = 0; for (let k = 0; k < win && e < best; k += 2) { const v = got[at + l + k] - ref[at + k]; e += v * v; }
            if (e < best) { best = e; lag = l; }
        }
        return lag;
    }

    /** An ID3v2.3 tag holding the cover (APIC, front cover), put before an MP3's frames. */
    function id3Cover(cover) {
        const enc = new TextEncoder(), mime = enc.encode(cover.mime || 'image/jpeg'), data = cover.bytes;
        const body = 1 + mime.length + 1 + 1 + 1 + data.length;
        const tag = new Uint8Array(10 + 10 + body), view = new DataView(tag.buffer);
        tag.set([0x49, 0x44, 0x33, 3, 0, 0], 0);
        const size = 10 + body; tag[6] = (size >>> 21) & 0x7f; tag[7] = (size >>> 14) & 0x7f; tag[8] = (size >>> 7) & 0x7f; tag[9] = size & 0x7f;
        tag.set([0x41, 0x50, 0x49, 0x43], 10); view.setUint32(14, body, false);
        let at = 20;
        tag[at++] = 0; tag.set(mime, at); at += mime.length; tag[at++] = 0; tag[at++] = 3; tag[at++] = 0;
        tag.set(data, at);
        return tag;
    }

    /** 16-bit FLAC of every channel the buffer has (one or two), with the loop as comments and the cover when given. */
    function encodeFlac(buffer, loop, cover) {
        const channels = channelData(buffer).map(toInt16), numChannels = channels.length, total = buffer.length, rate = buffer.sampleRate;
        const w = new BitWriter(Math.max(65536, total * numChannels));
        w.write(0x664C6143, 32); // fLaC
        // STREAMINFO
        w.write(0, 1); w.write(0, 7); w.write(34, 24);
        w.write(FLAC_BLOCK, 16); w.write(FLAC_BLOCK, 16); w.write(0, 24); w.write(0, 24);
        w.write(rate, 20); w.write(numChannels - 1, 3); w.write(15, 5);
        w.write(Math.floor(total / 2 ** 32), 4); w.write(total >>> 0, 32);
        for (let i = 0; i < 4; i++) w.write(0, 32); // no MD5 (allowed: "unknown")
        // VORBIS_COMMENT, the last metadata block
        const enc = new TextEncoder(), vendor = enc.encode('RPG Reactor'), comments = loopComments(loop).map(c => enc.encode(c));
        const size = 4 + vendor.length + 4 + comments.reduce((s, c) => s + 4 + c.length, 0);
        const picture = cover && cover.bytes && cover.bytes.length ? pictureBlock(cover) : null;
        w.write(picture ? 0 : 1, 1); w.write(4, 7); w.write(size, 24);
        const le32 = v => { w.write(v & 0xFF, 8); w.write((v >>> 8) & 0xFF, 8); w.write((v >>> 16) & 0xFF, 8); w.write((v >>> 24) & 0xFF, 8); };
        le32(vendor.length); for (const b of vendor) w.write(b, 8);
        le32(comments.length); for (const c of comments) { le32(c.length); for (const b of c) w.write(b, 8); }
        if (picture) { w.write(1, 1); w.write(6, 7); w.write(picture.length, 24); for (const b of picture) w.write(b, 8); }
        // Frames
        const L = new Int32Array(FLAC_BLOCK), Rr = new Int32Array(FLAC_BLOCK), M = new Int32Array(FLAC_BLOCK), S = new Int32Array(FLAC_BLOCK);
        for (let frame = 0, at = 0; at < total; frame++, at += FLAC_BLOCK) {
            const n = Math.min(FLAC_BLOCK, total - at);
            const start = w.pos;
            let assignment, subs;
            if (numChannels === 1) {
                for (let i = 0; i < n; i++) L[i] = channels[0][at + i];
                assignment = 0; subs = [[L, 16, planSubframe(L, n, 16)]];
            } else {
                for (let i = 0; i < n; i++) { const l = channels[0][at + i], r = channels[1][at + i]; L[i] = l; Rr[i] = r; M[i] = (l + r) >> 1; S[i] = l - r; }
                const pl = planSubframe(L, n, 16), pr = planSubframe(Rr, n, 16), pm = planSubframe(M, n, 16), ps = planSubframe(S, n, 17);
                const options = [
                    [1, pl.bits + pr.bits, [[L, 16, pl], [Rr, 16, pr]]],
                    [8, pl.bits + ps.bits, [[L, 16, pl], [S, 17, ps]]],
                    [9, ps.bits + pr.bits, [[S, 17, ps], [Rr, 16, pr]]],
                    [10, pm.bits + ps.bits, [[M, 16, pm], [S, 17, ps]]]
                ].sort((a, b) => a[1] - b[1]);
                assignment = options[0][0]; subs = options[0][2];
            }
            w.write(0x3FFE, 14); w.write(0, 1); w.write(0, 1);  // sync, reserved, fixed block size
            w.write(7, 4); w.write(0, 4);                       // block size: 16 bits at the end; rate from STREAMINFO
            w.write(assignment, 4); w.write(4, 3); w.write(0, 1); // 16-bit samples
            writeUtf8(w, frame);
            w.write(n - 1, 16);
            w.write(crc8(w.bytes, start, w.pos), 8);
            for (const [x, bps, plan] of subs) writeSubframe(w, x, n, bps, plan);
            w.align();
            w.write(crc16(w.bytes, start, w.pos), 16);
        }
        w.align();
        return w.bytes.buffer.slice(0, w.pos);
    }

    /**
     * The lamejs module. Its 1.2.1 package reads three of its own classes as
     * globals that nothing defines, so they are put in place first; the
     * package still encodes correctly once they are.
     */
    function loadLame(requireFn) {
        const req = requireFn || (typeof require === 'function' ? require : null);
        if (!req) return null;
        // NW.js runs browser and Node contexts separately: install lamejs's
        // undeclared globals on both Node's `global` and browser `globalThis`/`window`.
        const scopes = [];
        if (typeof global !== 'undefined' && global) scopes.push(global);
        if (typeof globalThis !== 'undefined' && globalThis && !scopes.includes(globalThis)) scopes.push(globalThis);
        if (typeof window !== 'undefined' && window && !scopes.includes(window)) scopes.push(window);
        for (const name of ['MPEGMode', 'Lame', 'BitStream']) {
            if (scopes.every(s => s[name])) continue;
            let mod = scopes.map(s => s[name]).find(Boolean);
            if (!mod) {
                try { mod = req('lamejs/src/js/' + name + '.js'); } catch (error) { /* an older package has them inside */ }
            }
            if (mod) for (const s of scopes) if (!s[name]) s[name] = mod;
        }
        return req('lamejs');
    }

    /** Samples an MP3 from lamejs decodes to before its sound: lamejs's 576 and the decoder's 529 (decodedOffset). */
    const MP3_DELAY = 1105;
    /** MP3 through lamejs (`lame` is the module from loadLame). */
    function encodeMp3(buffer, kbps, lame) {
        if (!lame || !lame.Mp3Encoder) throw new Error('The MP3 encoder (lamejs) is not available.');
        const channels = channelData(buffer), ints = channels.map(toInt16);
        const encoder = new lame.Mp3Encoder(channels.length, buffer.sampleRate, kbps || 128);
        const parts = [];
        const block = 1152;
        for (let i = 0; i < buffer.length; i += block) {
            const left = ints[0].subarray(i, i + block), right = ints[1] ? ints[1].subarray(i, i + block) : undefined;
            const part = right ? encoder.encodeBuffer(left, right) : encoder.encodeBuffer(left);
            if (part.length) parts.push(part);
        }
        const tail = encoder.flush();
        if (tail.length) parts.push(tail);
        const total = parts.reduce((n, p) => n + p.length, 0), out = new Uint8Array(total);
        let at = 0;
        for (const p of parts) { out.set(p, at); at += p.length; }
        return out.buffer;
    }

    // ---- Ogg container ------------------------------------------------------

    const CRC_TABLE = (() => {
        const table = new Uint32Array(256);
        for (let i = 0; i < 256; i++) {
            let r = i << 24;
            for (let j = 0; j < 8; j++) r = (r & 0x80000000) ? ((r << 1) ^ 0x04c11db7) : (r << 1);
            table[i] = r >>> 0;
        }
        return table;
    })();

    /** The Ogg page checksum: CRC-32, polynomial 0x04c11db7, no reflection, no final xor. */
    function oggCrc(bytes) {
        let crc = 0;
        for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
        return crc >>> 0;
    }

    function oggRawPage(lacing, chunks, { serial, sequence, granule, flags = 0 }) {
        if (lacing.length > 255) throw new Error('too many packet segments for one Ogg page');
        const payload = chunks.reduce((n, p) => n + p.length, 0);
        const page = new Uint8Array(27 + lacing.length + payload), view = new DataView(page.buffer);
        page.set([0x4f, 0x67, 0x67, 0x53], 0);
        page[4] = 0;
        page[5] = flags;
        view.setBigInt64(6, BigInt(granule), true);
        view.setUint32(14, serial >>> 0, true);
        view.setUint32(18, sequence >>> 0, true);
        view.setUint32(22, 0, true);
        page[26] = lacing.length;
        page.set(lacing, 27);
        let at = 27 + lacing.length;
        for (const chunk of chunks) { page.set(chunk, at); at += chunk.length; }
        view.setUint32(22, oggCrc(page), true);
        return page;
    }

    /**
     * One Ogg page holding whole packets. `granule` is the page's granule
     * position (a BigInt or a number), `flags` the header type (2 first
     * page, 4 last page).
     */
    function oggPage(packets, opts) {
        const lacing = [];
        for (const packet of packets) {
            let left = packet.length;
            while (left >= 255) { lacing.push(255); left -= 255; }
            lacing.push(left);
        }
        return oggRawPage(lacing, packets, opts);
    }

    function opusHead(channels, preSkip, inputSampleRate) {
        const head = new Uint8Array(19), view = new DataView(head.buffer);
        head.set([0x4f, 0x70, 0x75, 0x73, 0x48, 0x65, 0x61, 0x64], 0);
        head[8] = 1;
        head[9] = channels;
        view.setUint16(10, preSkip, true);
        view.setUint32(12, inputSampleRate, true);
        view.setInt16(16, 0, true);
        head[18] = 0;
        return head;
    }

    function opusTags(vendor, comments = []) {
        const enc = new TextEncoder(), text = enc.encode(vendor || 'RPG Reactor'), list = comments.map(c => enc.encode(c));
        const tags = new Uint8Array(8 + 4 + text.length + 4 + list.reduce((s, c) => s + 4 + c.length, 0)), view = new DataView(tags.buffer);
        tags.set([0x4f, 0x70, 0x75, 0x73, 0x54, 0x61, 0x67, 0x73], 0);
        view.setUint32(8, text.length, true);
        tags.set(text, 12);
        let at = 12 + text.length;
        view.setUint32(at, list.length, true); at += 4;
        for (const c of list) { view.setUint32(at, c.length, true); tags.set(c, at + 4); at += 4 + c.length; }
        return tags;
    }

    /**
     * An Ogg Opus file from encoded packets: [{data: Uint8Array, samples}]
     * (samples at 48 kHz per packet), the OpusHead bytes (from the encoder's
     * decoder description, or built here), and the pre-skip in samples.
     * When `totalSamples` (source length at 48 kHz) is provided, RFC 7845
     * granule positions start from 0 and the EOS page is trimmed to
     * `preSkip + totalSamples` so encoder flush padding is discarded.
     */
    function oggOpusFile(packets, { head, preSkip = 312, channels = 1, inputSampleRate = 48000, serial = 0x52524f50, perPage = 50, totalSamples, comments = [] } = {}) {
        const pages = [];
        let sequence = 0;
        pages.push(oggPage([head || opusHead(channels, preSkip, inputSampleRate)], { serial, sequence: sequence++, granule: 0, flags: 2 }));
        // The tags packet: a cover makes it larger than one page holds (255 segments of 255 bytes), so it runs on over
        // continued pages; only the page where it ends has a granule (0), the others -1 (RFC 3533).
        const tags = opusTags(undefined, comments);
        for (let start = 0, first = true; ; first = false) {
            const lacing = [], from = start;
            while (lacing.length < 255) { const n = Math.min(255, tags.length - start); lacing.push(n); start += n; if (n < 255) break; }
            const ends = lacing[lacing.length - 1] < 255;
            pages.push(oggRawPage(lacing, [tags.subarray(from, start)], { serial, sequence: sequence++, granule: ends ? 0 : -1, flags: first ? 0 : 1 }));
            if (ends) break;
        }
        const hasTotal = typeof totalSamples === 'number' && Number.isFinite(totalSamples) && totalSamples >= 0;
        const targetEnd = hasTotal ? BigInt(preSkip) + BigInt(Math.round(totalSamples)) : null;
        let granule = hasTotal ? 0n : BigInt(preSkip);
        let prevGranule = 0n;
        let group = [];
        let groupSegments = 0;
        const flushGroup = (isLast) => {
            if (!group.length) return;
            let pageGranule = granule;
            if (isLast && targetEnd !== null) {
                pageGranule = targetEnd < prevGranule ? prevGranule : (targetEnd > granule ? granule : targetEnd);
            }
            pages.push(oggPage(group.map(p => p.data), { serial, sequence: sequence++, granule: pageGranule, flags: isLast ? 4 : 0 }));
            prevGranule = pageGranule;
            group = [];
            groupSegments = 0;
        };
        for (let i = 0; i < packets.length; i++) {
            const p = packets[i];
            const segs = Math.floor(p.data.length / 255) + 1;
            const isLast = i === packets.length - 1;
            if (segs > 255) {
                flushGroup(false);
                granule += BigInt(p.samples || 0);
                let offset = 0;
                let cont = 0;
                const fullLacing = new Array(255).fill(255);
                while (p.data.length - offset >= 255 * 255) {
                    const slice = p.data.subarray(offset, offset + 255 * 255);
                    pages.push(oggRawPage(fullLacing, [slice], { serial, sequence: sequence++, granule: -1n, flags: cont }));
                    offset += 255 * 255;
                    cont = 1;
                }
                const tail = p.data.subarray(offset);
                let pageGranule = granule;
                if (isLast && targetEnd !== null) {
                    pageGranule = targetEnd < prevGranule ? prevGranule : (targetEnd > granule ? granule : targetEnd);
                }
                pages.push(oggPage([tail], { serial, sequence: sequence++, granule: pageGranule, flags: cont | (isLast ? 4 : 0) }));
                prevGranule = pageGranule;
                continue;
            }
            if (group.length > 0 && (group.length >= perPage || groupSegments + segs > 255)) {
                flushGroup(false);
            }
            group.push(p);
            groupSegments += segs;
            granule += BigInt(p.samples || 0);
        }
        flushGroup(true);
        if (!packets.length) pages.push(oggPage([], { serial, sequence: sequence++, granule: 0, flags: 4 }));
        const total = pages.reduce((n, p) => n + p.length, 0), out = new Uint8Array(total);
        let at = 0;
        for (const p of pages) { out.set(p, at); at += p.length; }
        return out.buffer;
    }

    /** The buffer at 48 kHz, which is what Opus works in. */
    async function resampleTo48k(buffer) {
        if (buffer.sampleRate === 48000 || typeof OfflineAudioContext === 'undefined') return buffer;
        const channels = Math.max(1, Math.min(2, buffer.numberOfChannels || 1));
        const length = Math.ceil(buffer.length * 48000 / buffer.sampleRate);
        const offline = new OfflineAudioContext(channels, length, 48000);
        const source = offline.createBufferSource();
        source.buffer = buffer;
        source.connect(offline.destination);
        source.start(0);
        return offline.startRendering();
    }

    /** Ogg Opus through WebCodecs. Rejects when the browser has no Opus encoder. */
    async function encodeOggOpus(buffer, kbps, loop, cover, seamless) {
        if (typeof AudioEncoder === 'undefined' || typeof AudioData === 'undefined') throw new Error('This build cannot encode Opus; save as WAV or MP3.');
        const resampled = await resampleTo48k(buffer);
        // A loop is encoded with what follows its end when it plays, the loop's own start, after it: the encoder's last
        // packets then hold the end whole (its pre-skip set right below, the last 2 ms decoded as silence). The file
        // still ends where the sound does (its granule).
        let source = resampled;
        if (seamless) {
            const tail = 4800, from = Math.min(resampled.length - 1, Math.round((loop ? loop.start : 0) * 48000 / buffer.sampleRate));
            const data = []; for (let c = 0; c < resampled.numberOfChannels; c++) { const src = resampled.getChannelData(c), out = new Float32Array(resampled.length + tail); out.set(src); for (let i = 0; i < tail; i++) out[resampled.length + i] = src[Math.min(src.length - 1, from + i)]; data.push(out); }
            source = { length: resampled.length + tail, sampleRate: resampled.sampleRate, numberOfChannels: resampled.numberOfChannels, getChannelData: c => data[c] };
        }
        const channels = Math.max(1, Math.min(2, source.numberOfChannels || 1)), sampleRate = source.sampleRate;
        const config = { codec: 'opus', sampleRate, numberOfChannels: channels, bitrate: (kbps || 96) * 1000 };
        const support = await AudioEncoder.isConfigSupported(config).catch(() => ({ supported: false }));
        if (!support || !support.supported) throw new Error('This build cannot encode Opus; save as WAV or MP3.');
        const packets = [];
        let head = null, failure = null;
        const encoder = new AudioEncoder({
            output: (chunk, metadata) => {
                const description = metadata && metadata.decoderConfig && metadata.decoderConfig.description;
                if (description && !head) head = new Uint8Array(description instanceof ArrayBuffer ? description : description.buffer.slice(description.byteOffset, description.byteOffset + description.byteLength));
                const data = new Uint8Array(chunk.byteLength);
                chunk.copyTo(data);
                packets.push({ data, samples: Math.round((chunk.duration || 20000) * 48000 / 1e6) });
            },
            error: error => { failure = error; }
        });
        encoder.configure(config);
        const frame = Math.round(sampleRate * 0.02);
        for (let at = 0; at < source.length; at += frame) {
            const count = Math.min(frame, source.length - at);
            const planar = new Float32Array(count * channels);
            for (let c = 0; c < channels; c++) planar.set(source.getChannelData(c).subarray(at, at + count), c * count);
            const audio = new AudioData({ format: 'f32-planar', sampleRate, numberOfFrames: count, numberOfChannels: channels, timestamp: Math.round(at * 1e6 / sampleRate), data: planar });
            encoder.encode(audio);
            audio.close();
        }
        await encoder.flush();
        encoder.close();
        if (failure) throw failure;
        let preSkip = 312;
        if (head && head.length >= 12 && String.fromCharCode(...head.subarray(0, 8)) === 'OpusHead') preSkip = new DataView(head.buffer, head.byteOffset, head.byteLength).getUint16(10, true);
        else head = null;
        // The decoder (Chromium's) gives the last 3 ms of an Opus file as silence: a loop keeps 20 ms of what follows
        // its end, its own start, and its loop points say where it ends (the game loops on them; measured 2026-12-13).
        const totalSamples = Math.round(resampled.length * 48000 / sampleRate) + (seamless ? 960 : 0);
        if (seamless && !loop) loop = { start: 0, length: buffer.length };
        // The game reads an Opus file's loop counts at the rate OpusHead records: the buffer's own.
        const wrap = extra => {
            let h = head;
            if (h && extra) { h = h.slice(); const v = new DataView(h.buffer, h.byteOffset, h.byteLength); v.setUint16(10, Math.max(0, v.getUint16(10, true) + extra), true); }
            return oggOpusFile(packets, { head: h, preSkip: Math.max(0, preSkip + extra), channels, inputSampleRate: buffer.sampleRate, totalSamples, comments: oggComments(loop, cover) });
        };
        let bytes = wrap(0);
        // A loop: the pre-skip set to what the decoder really puts before the sound, so the file decodes to the
        // buffer sample for sample and its loop meets itself (it came 109 samples late, its end cut: decodedOffset).
        if (seamless) {
            const lag = await decodedOffset(bytes, buffer);
            if (lag) bytes = wrap(Math.round(lag * 48000 / buffer.sampleRate));
        }
        return bytes;
    }

    /**
     * The file bytes for a format, as an ArrayBuffer. `lame` is the lamejs module when MP3 is wanted; `loop`
     * ({ start, length } in samples) is written into the formats that carry one.
     */
    async function encode(buffer, format, quality, lame, loop, cover, { seamless = false } = {}) {
        cover = cover && cover.bytes && cover.bytes.length ? cover : null;
        if (format === 'mp3') {
            const frames = encodeMp3(buffer, bitrateFor('mp3', quality), lame);
            // `seamless`: the sound loops (from `loop.start`, else from its start). MP3 pads both ends with silence, so
            // the loop is written as TXXX loop points past the padding, where the game loops it.
            let mp3Loop = null;
            if (seamless || loop) {
                const lag = await decodedOffset(frames, buffer);
                const pad = lag === null ? MP3_DELAY : lag;
                mp3Loop = loop ? { start: loop.start + pad, length: loop.length } : { start: pad, length: buffer.length };
            }
            const tag = id3Tag(cover, mp3Loop);
            if (!tag) return frames;
            const out = new Uint8Array(tag.length + frames.byteLength);
            out.set(tag, 0); out.set(new Uint8Array(frames), tag.length);
            return out.buffer;
        }
        if (format === 'ogg') return encodeOggOpus(buffer, bitrateFor('ogg', quality), loop, cover, seamless || !!loop);
        if (format === 'flac' || format === 'wav') return encodeOffThread(buffer, format, loop, cover);
        return encodeWav(buffer, loop);
    }

    /**
     * WAV or FLAC made on a worker thread, so a long track does not hold up the editor (FLAC: about 25 ms per second
     * of stereo music, 6 s for a 4-minute take). Resolves to an ArrayBuffer.
     */
    function encodeOffThread(buffer, format, loop, cover) {
        if (typeof Worker === 'undefined' || !scriptUrl) return Promise.resolve(format === 'flac' ? encodeFlac(buffer, loop, cover) : encodeWav(buffer, loop));
        const channels = channelData(buffer).map(c => c.slice());
        return new Promise((resolve, reject) => {
            const worker = new Worker(scriptUrl);
            worker.onmessage = e => { worker.terminate(); if (e.data && e.data.error) reject(new Error(e.data.error)); else resolve(e.data.bytes); };
            worker.onerror = e => { worker.terminate(); reject(new Error(e.message || 'the encoder stopped')); };
            worker.postMessage({ format, loop, cover: format === 'flac' && cover ? cover : null, rate: buffer.sampleRate, length: buffer.length, channels }, channels.map(c => c.buffer));
        });
    }
    const scriptUrl = typeof document !== 'undefined' && document.currentScript ? document.currentScript.src : null;
    // Run as that worker: encode what is sent and send the bytes back.
    if (typeof WorkerGlobalScope !== 'undefined' && typeof self !== 'undefined' && self instanceof WorkerGlobalScope) {
        self.onmessage = e => {
            try {
                const { format, loop, cover, rate, length, channels } = e.data;
                const buffer = { sampleRate: rate, length, numberOfChannels: channels.length, getChannelData: c => channels[c] };
                const bytes = format === 'flac' ? encodeFlac(buffer, loop, cover) : encodeWav(buffer, loop);
                self.postMessage({ bytes }, [bytes]);
            } catch (error) { self.postMessage({ error: String(error && error.message || error) }); }
        };
    }

    const api = { FORMATS, bitrateFor, loadLame, encodeWav, encodeFlac, encodeOffThread, encodeMp3, encodeOggOpus, encode, oggCrc, oggPage, oggOpusFile, opusHead, opusTags, pictureBlock, id3Cover, id3Tag, decodedOffset, MP3_DELAY };
    root.RRAudioExport = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
