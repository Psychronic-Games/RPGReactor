'use strict';
// ---- a small Marshal 4.8 writer, enough to build RGSS data -------------------
function marshal(value) {
    const out = [4, 8];
    const symbols = new Map();
    const long = (n) => {
        if (n === 0) return out.push(0);
        if (n > 0 && n < 123) return out.push(n + 5);
        if (n < 0 && n > -124) return out.push((n - 5) & 0xff);
        const bytes = []; let v = n;
        for (let i = 0; i < 4; i++) { bytes.push(v & 0xff); v >>= 8; if (n >= 0 ? v === 0 : v === -1) break; }
        out.push((n >= 0 ? bytes.length : -bytes.length) & 0xff, ...bytes);
    };
    const bytes = (b) => { long(b.length); out.push(...b); };
    const sym = (name) => {
        if (symbols.has(name)) { out.push(0x3b); return long(symbols.get(name)); }
        symbols.set(name, symbols.size); out.push(0x3a); bytes([...Buffer.from(name, 'utf8')]);
    };
    const write = (v) => {
        if (v === null || v === undefined) return out.push(0x30);
        if (v === true) return out.push(0x54);
        if (v === false) return out.push(0x46);
        if (v instanceof Uint8Array) { out.push(0x22); return bytes([...v]); }
        if (typeof v === 'number') { out.push(0x69); return long(v); }
        if (typeof v === 'string') { out.push(0x49, 0x22); bytes([...Buffer.from(v, 'utf8')]); long(1); sym('E'); return out.push(0x54); }
        if (Array.isArray(v)) { out.push(0x5b); long(v.length); return v.forEach(write); }
        if (v.__table) {
            const { xsize, ysize = 1, zsize = 1, data } = v.__table;
            const b = Buffer.alloc(20 + data.length * 2);
            b.writeInt32LE(zsize > 1 ? 3 : ysize > 1 ? 2 : 1, 0); b.writeInt32LE(xsize, 4); b.writeInt32LE(ysize, 8); b.writeInt32LE(zsize, 12); b.writeInt32LE(data.length, 16);
            data.forEach((d, i) => b.writeInt16LE(d, 20 + i * 2));
            out.push(0x75); sym('Table'); return bytes([...b]);
        }
        if (v.__hash) { out.push(0x7b); long(v.__hash.length); for (const [k, x] of v.__hash) { write(k); write(x); } return; }
        const { __class, ...ivars } = v;
        out.push(0x6f); sym(__class); long(Object.keys(ivars).length);
        for (const [k, x] of Object.entries(ivars)) { sym('@' + k); write(x); }
    };
    write(value);
    return Uint8Array.from(out);
}

module.exports = { marshal };
