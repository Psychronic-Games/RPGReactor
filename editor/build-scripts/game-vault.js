/**
 * The reader a deployed game carries when its data, 3D models and effects are encrypted (vault-encryption.js writes
 * the files and this script into the build; no other game has it). It is the first script of the page.
 *
 * An encrypted file keeps its name: MAGIC, a 12-byte nonce, then the file under ChaCha20. Whatever asks for a file of
 * those folders (the runtime, Three.js, Effekseer, a plugin) gets it decrypted: XMLHttpRequest, fetch, an image's src
 * and, on the desktop, Node's fs. Workers made from a script in memory carry the reader too. A file without the mark
 * is handed over as it is.
 *
 * The key ships with the game, as it must for the game to run: this stops files being copied out of the game's folder,
 * not somebody who takes the program apart.
 */
function installReactorVault(config) {
    'use strict';
    const root = typeof self !== 'undefined' ? self : globalThis;
    if (root.__rrVault) return root.__rrVault;
    const MAGIC = [0x52, 0x52, 0x56, 0x41, 0x55, 0x4c, 0x54, 0x31]; // "RRVAULT1"
    const HEAD = MAGIC.length + 12;
    const key = new Uint32Array(8);
    for (let i = 0; i < 8; i++) key[i] = (config.a[i] ^ config.b[i]) >>> 0;

    /** ChaCha20 (RFC 8439, the counter from 0) over `bytes`, in place; its first byte lies on a multiple of four. */
    function cipher(bytes, nonce) {
        const n = new DataView(nonce.buffer, nonce.byteOffset, 12);
        const n0 = n.getUint32(0, true), n1 = n.getUint32(4, true), n2 = n.getUint32(8, true);
        const k0 = key[0] | 0, k1 = key[1] | 0, k2 = key[2] | 0, k3 = key[3] | 0, k4 = key[4] | 0, k5 = key[5] | 0, k6 = key[6] | 0, k7 = key[7] | 0;
        const whole = bytes.length >>> 6, words = new Int32Array(bytes.buffer, bytes.byteOffset, whole << 4), last = new Int32Array(16);
        const blocks = Math.ceil(bytes.length / 64);
        for (let block = 0; block < blocks; block++) {
            let a0 = 0x61707865, a1 = 0x3320646e, a2 = 0x79622d32, a3 = 0x6b206574, b0 = k0, b1 = k1, b2 = k2, b3 = k3;
            let c0 = k4, c1 = k5, c2 = k6, c3 = k7, d0 = block, d1 = n0 | 0, d2 = n1 | 0, d3 = n2 | 0;
            for (let round = 0; round < 10; round++) {
                a0 = a0 + b0 | 0; d0 ^= a0; d0 = d0 << 16 | d0 >>> 16; c0 = c0 + d0 | 0; b0 ^= c0; b0 = b0 << 12 | b0 >>> 20;
                a0 = a0 + b0 | 0; d0 ^= a0; d0 = d0 << 8 | d0 >>> 24; c0 = c0 + d0 | 0; b0 ^= c0; b0 = b0 << 7 | b0 >>> 25;
                a1 = a1 + b1 | 0; d1 ^= a1; d1 = d1 << 16 | d1 >>> 16; c1 = c1 + d1 | 0; b1 ^= c1; b1 = b1 << 12 | b1 >>> 20;
                a1 = a1 + b1 | 0; d1 ^= a1; d1 = d1 << 8 | d1 >>> 24; c1 = c1 + d1 | 0; b1 ^= c1; b1 = b1 << 7 | b1 >>> 25;
                a2 = a2 + b2 | 0; d2 ^= a2; d2 = d2 << 16 | d2 >>> 16; c2 = c2 + d2 | 0; b2 ^= c2; b2 = b2 << 12 | b2 >>> 20;
                a2 = a2 + b2 | 0; d2 ^= a2; d2 = d2 << 8 | d2 >>> 24; c2 = c2 + d2 | 0; b2 ^= c2; b2 = b2 << 7 | b2 >>> 25;
                a3 = a3 + b3 | 0; d3 ^= a3; d3 = d3 << 16 | d3 >>> 16; c3 = c3 + d3 | 0; b3 ^= c3; b3 = b3 << 12 | b3 >>> 20;
                a3 = a3 + b3 | 0; d3 ^= a3; d3 = d3 << 8 | d3 >>> 24; c3 = c3 + d3 | 0; b3 ^= c3; b3 = b3 << 7 | b3 >>> 25;
                a0 = a0 + b1 | 0; d3 ^= a0; d3 = d3 << 16 | d3 >>> 16; c2 = c2 + d3 | 0; b1 ^= c2; b1 = b1 << 12 | b1 >>> 20;
                a0 = a0 + b1 | 0; d3 ^= a0; d3 = d3 << 8 | d3 >>> 24; c2 = c2 + d3 | 0; b1 ^= c2; b1 = b1 << 7 | b1 >>> 25;
                a1 = a1 + b2 | 0; d0 ^= a1; d0 = d0 << 16 | d0 >>> 16; c3 = c3 + d0 | 0; b2 ^= c3; b2 = b2 << 12 | b2 >>> 20;
                a1 = a1 + b2 | 0; d0 ^= a1; d0 = d0 << 8 | d0 >>> 24; c3 = c3 + d0 | 0; b2 ^= c3; b2 = b2 << 7 | b2 >>> 25;
                a2 = a2 + b3 | 0; d1 ^= a2; d1 = d1 << 16 | d1 >>> 16; c0 = c0 + d1 | 0; b3 ^= c0; b3 = b3 << 12 | b3 >>> 20;
                a2 = a2 + b3 | 0; d1 ^= a2; d1 = d1 << 8 | d1 >>> 24; c0 = c0 + d1 | 0; b3 ^= c0; b3 = b3 << 7 | b3 >>> 25;
                a3 = a3 + b0 | 0; d2 ^= a3; d2 = d2 << 16 | d2 >>> 16; c1 = c1 + d2 | 0; b0 ^= c1; b0 = b0 << 12 | b0 >>> 20;
                a3 = a3 + b0 | 0; d2 ^= a3; d2 = d2 << 8 | d2 >>> 24; c1 = c1 + d2 | 0; b0 ^= c1; b0 = b0 << 7 | b0 >>> 25;
            }
            const out = block < whole ? words : last, at = block < whole ? block << 4 : 0;
            if (block >= whole) last.fill(0);
            out[at] ^= a0 + 0x61707865; out[at + 1] ^= a1 + 0x3320646e; out[at + 2] ^= a2 + 0x79622d32; out[at + 3] ^= a3 + 0x6b206574;
            out[at + 4] ^= b0 + k0; out[at + 5] ^= b1 + k1; out[at + 6] ^= b2 + k2; out[at + 7] ^= b3 + k3;
            out[at + 8] ^= c0 + k4; out[at + 9] ^= c1 + k5; out[at + 10] ^= c2 + k6; out[at + 11] ^= c3 + k7;
            out[at + 12] ^= d0 + block; out[at + 13] ^= d1 + n0; out[at + 14] ^= d2 + n1; out[at + 15] ^= d3 + n2;
        }
        const tail = new Uint8Array(last.buffer);
        for (let i = whole << 6; i < bytes.length; i++) bytes[i] ^= tail[i & 63];
        return bytes;
    }

    const marked = bytes => bytes.length >= HEAD && MAGIC.every((value, i) => bytes[i] === value);
    /** The file's own bytes: decrypted into new memory when it carries the mark, `bytes` itself when not. */
    const open = bytes => (marked(bytes) ? cipher(bytes.slice(HEAD), bytes.slice(MAGIC.length, HEAD)) : bytes);
    const vault = root.__rrVault = { open, cipher };
    if (config.bare) return vault;

    /** Whether an address is a file of the encrypted folders. */
    const ours = url => {
        if (!url) return false;
        try {
            const full = new URL(String(url), config.base || document.baseURI).href;
            const base = config.base || new URL('.', document.baseURI).href;
            return full.startsWith(base) && config.roots.test(decodeURIComponent(full.slice(base.length).split(/[?#]/)[0]));
        } catch (error) { return false; }
    };
    const TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml', json: 'application/json' };
    const typeOf = url => TYPES[(/\.(\w+)(?:[?#]|$)/.exec(String(url)) || [])[1]] || 'application/octet-stream';

    // ── fetch ──
    const plainFetch = root.fetch && root.fetch.bind(root);
    if (plainFetch) {
        root.fetch = async function(input, init) {
            const url = typeof input === 'string' || input instanceof URL ? String(input) : input && input.url;
            const response = await plainFetch(input, init);
            if (!ours(url) || !response.body) return response;
            const bytes = open(new Uint8Array(await response.arrayBuffer()));
            const opened = new Response(bytes, { status: response.status || 200, statusText: response.statusText, headers: { 'content-type': response.headers.get('content-type') || typeOf(url) } });
            Object.defineProperty(opened, 'url', { value: response.url });
            return opened;
        };
    }

    // ── XMLHttpRequest: read as bytes, handed over as the type that was asked for ──
    const Xhr = root.XMLHttpRequest;
    if (Xhr) {
        const asked = new WeakMap(), proto = Xhr.prototype;
        const own = name => Object.getOwnPropertyDescriptor(proto, name);
        const type = own('responseType'), body = own('response'), text = own('responseText');
        const openRequest = proto.open;
        proto.open = function(method, url, async) {
            const want = asked.has(this) ? asked.get(this).want : type.get.call(this);
            asked.delete(this);
            const result = openRequest.apply(this, arguments);
            if (ours(url)) {
                const sync = arguments.length > 2 && !async;
                asked.set(this, { want, sync, bytes: null, value: undefined });
                // A synchronous request can't ask for bytes: every byte comes as one character instead.
                if (sync) this.overrideMimeType('text/plain; charset=x-user-defined');
                else type.set.call(this, 'arraybuffer');
            } else if (want !== type.get.call(this)) type.set.call(this, want);
            return result;
        };
        const bytesOf = (xhr, entry) => {
            if (xhr.readyState !== 4) return null;
            if (!entry.bytes) {
                let raw = null;
                if (entry.sync) raw = Uint8Array.from(text.get.call(xhr), letter => letter.charCodeAt(0) & 255);
                else { const buffer = body.get.call(xhr); raw = buffer && new Uint8Array(buffer); }
                entry.bytes = raw && open(raw);
            }
            return entry.bytes;
        };
        const textOf = (xhr, entry) => { const bytes = bytesOf(xhr, entry); return bytes ? new TextDecoder().decode(bytes) : ''; };
        const answer = (xhr, entry) => {
            if (entry.want === '' || entry.want === 'text') return textOf(xhr, entry);
            const bytes = bytesOf(xhr, entry);
            if (!bytes) return null;
            if (entry.want === 'json') { try { return JSON.parse(new TextDecoder().decode(bytes)); } catch (error) { return null; } }
            if (entry.want === 'blob') return new Blob([bytes], { type: typeOf(xhr.responseURL) });
            return bytes.byteLength === bytes.buffer.byteLength ? bytes.buffer : bytes.slice().buffer;
        };
        Object.defineProperty(proto, 'responseType', {
            configurable: true, enumerable: true,
            get() { const entry = asked.get(this); return entry ? entry.want : type.get.call(this); },
            set(value) { const entry = asked.get(this); if (entry) entry.want = String(value); else type.set.call(this, value); }
        });
        Object.defineProperty(proto, 'response', {
            configurable: true, enumerable: true,
            get() {
                const entry = asked.get(this);
                if (!entry) return body.get.call(this);
                if (this.readyState !== 4) return answer(this, entry);
                // The same object every time, as the browser's own.
                if (entry.value === undefined) entry.value = answer(this, entry);
                return entry.value;
            }
        });
        Object.defineProperty(proto, 'responseText', {
            configurable: true, enumerable: true,
            get() { const entry = asked.get(this); return entry ? textOf(this, entry) : text.get.call(this); }
        });
    }

    // ── An image's src ──
    if (root.HTMLImageElement) {
        const waiting = new WeakMap(), proto = root.HTMLImageElement.prototype;
        const src = Object.getOwnPropertyDescriptor(proto, 'src'), complete = Object.getOwnPropertyDescriptor(proto, 'complete'), decode = proto.decode;
        Object.defineProperty(proto, 'src', {
            configurable: true, enumerable: true,
            get() { const entry = waiting.get(this); return entry ? entry.url : src.get.call(this); },
            set(value) {
                waiting.delete(this);
                if (!ours(value)) { src.set.call(this, value); return; }
                const entry = { url: new URL(String(value), document.baseURI).href, ready: false };
                waiting.set(this, entry);
                const show = address => { if (waiting.get(this) === entry) { entry.ready = true; src.set.call(this, address); } };
                entry.done = root.fetch(entry.url).then(response => { if (!response.ok) throw new Error('HTTP ' + response.status); return response.arrayBuffer(); }).then(bytes => {
                    const address = URL.createObjectURL(new Blob([bytes], { type: typeOf(entry.url) }));
                    const release = () => { this.removeEventListener('load', release); this.removeEventListener('error', release); URL.revokeObjectURL(address); };
                    this.addEventListener('load', release);
                    this.addEventListener('error', release);
                    show(address);
                }, () => show('data:,')); // Not there: the image's own error event.
            }
        });
        Object.defineProperty(proto, 'complete', {
            configurable: true, enumerable: true,
            get() { const entry = waiting.get(this); return entry && !entry.ready ? false : complete.get.call(this); }
        });
        proto.decode = function() {
            const entry = waiting.get(this);
            return entry && !entry.ready ? entry.done.then(() => decode.call(this)) : decode.call(this);
        };
    }

    // ── Workers made from a script in memory: they fetch by themselves ──
    if (typeof document !== 'undefined' && root.URL && URL.createObjectURL) {
        const base = new URL('.', document.baseURI).href, makeUrl = URL.createObjectURL;
        URL.createObjectURL = function(object) {
            if (object instanceof Blob && object.type === 'text/javascript') {
                const inner = `{a:${JSON.stringify(config.a)},b:${JSON.stringify(config.b)},roots:${config.roots},base:${JSON.stringify(base)}}`;
                object = new Blob([`if(typeof document==='undefined')(${installReactorVault})(${inner});\n`, object], { type: object.type });
            }
            return makeUrl.call(URL, object);
        };
    }

    // ── The desktop's own file reads ──
    if (typeof require === 'function' && typeof process !== 'undefined' && process.versions && process.versions.node) {
        const fs = require('fs'), within = /[\\/]/;
        const file = name => typeof name === 'string' && within.test(name) && /[\\/](data|3d|effects)[\\/]/i.test(name);
        const encodingOf = options => (typeof options === 'string' ? options : options && options.encoding);
        const finish = (raw, options) => {
            let bytes = raw;
            if (marked(raw)) { const opened = open(new Uint8Array(raw)); bytes = Buffer.from(opened.buffer, opened.byteOffset, opened.byteLength); }
            const encoding = encodingOf(options);
            return encoding ? bytes.toString(encoding) : bytes;
        };
        const raw = options => (options && typeof options === 'object' ? { ...options, encoding: null } : null);
        const readSync = fs.readFileSync, read = fs.readFile, readLater = fs.promises.readFile;
        fs.readFileSync = function(name, options) { return file(name) ? finish(readSync.call(fs, name, raw(options)), options) : readSync.apply(fs, arguments); };
        fs.readFile = function(name, options, done) {
            if (!file(name)) return read.apply(fs, arguments);
            const callback = done || options, wanted = done ? options : null;
            return read.call(fs, name, raw(wanted), (error, bytes) => (error ? callback(error) : callback(null, finish(bytes, wanted))));
        };
        fs.promises.readFile = async function(name, options) { return file(name) ? finish(await readLater.call(fs.promises, name, raw(options)), options) : readLater.apply(fs.promises, arguments); };
    }
    return vault;
}
if (typeof module !== 'undefined' && module.exports) module.exports = installReactorVault;
