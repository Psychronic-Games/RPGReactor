const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');
const Export = require(path.join(__dirname, '..', 'src', 'forge', 'SoundEffectGenerator', 'AudioExport.js'));

function tone(seconds = 0.2, sampleRate = 44100, channels = 1) {
    const length = Math.round(seconds * sampleRate), data = [];
    for (let c = 0; c < channels; c++) { const ch = new Float32Array(length); for (let i = 0; i < length; i++) ch[i] = Math.sin(i * 440 * 2 * Math.PI / sampleRate) * 0.5; data.push(ch); }
    return { sampleRate, length, numberOfChannels: channels, getChannelData: c => data[c] };
}

test('the Ogg page checksum and page layout follow the Ogg specification', () => {
    // The CRC of the ASCII page "OggS" header alone is deterministic; a one-byte change alters it.
    const a = Export.oggCrc(new Uint8Array([1, 2, 3, 4])), b = Export.oggCrc(new Uint8Array([1, 2, 3, 5]));
    assert.notEqual(a, b);
    assert.equal(Export.oggCrc(new Uint8Array(0)), 0);
    const page = Export.oggPage([new Uint8Array(300), new Uint8Array(10)], { serial: 7, sequence: 3, granule: 960, flags: 4 });
    assert.equal(String.fromCharCode(...page.subarray(0, 4)), 'OggS');
    assert.equal(page[5], 4, 'last-page flag');
    const view = new DataView(page.buffer);
    assert.equal(view.getBigInt64(6, true), 960n);
    assert.equal(view.getUint32(14, true), 7);
    assert.equal(view.getUint32(18, true), 3);
    assert.equal(page[26], 3, 'a 300-byte packet is two lacing values (255 + 45), the 10-byte one a third');
    assert.deepEqual(Array.from(page.subarray(27, 30)), [255, 45, 10]);
    assert.equal(page.length, 27 + 3 + 310);
    // The stored checksum is the checksum of the page with that field zeroed.
    const stored = view.getUint32(22, true), copy = page.slice(); new DataView(copy.buffer).setUint32(22, 0, true);
    assert.equal(stored, Export.oggCrc(copy));
});

test('an Ogg Opus file opens with OpusHead and OpusTags pages and ends on a last-page flag with the total granule', () => {
    const packets = [{ data: new Uint8Array([1, 2, 3]), samples: 960 }, { data: new Uint8Array([4]), samples: 960 }];
    const file = new Uint8Array(Export.oggOpusFile(packets, { channels: 2, preSkip: 312, inputSampleRate: 44100 }));
    const pages = []; for (let i = 0; i + 4 <= file.length; i++) if (file[i] === 0x4f && file[i + 1] === 0x67 && file[i + 2] === 0x67 && file[i + 3] === 0x53) pages.push(i);
    assert.equal(pages.length, 3);
    const head = file.subarray(pages[0] + 28, pages[0] + 28 + 19);
    assert.equal(String.fromCharCode(...head.subarray(0, 8)), 'OpusHead');
    assert.equal(head[9], 2, 'channel count');
    assert.equal(new DataView(head.buffer, head.byteOffset).getUint16(10, true), 312, 'pre-skip');
    assert.equal(new DataView(head.buffer, head.byteOffset).getUint32(12, true), 44100, 'original rate');
    assert.equal(file[pages[0] + 5], 2, 'first page flagged as the stream start');
    assert.equal(String.fromCharCode(...file.subarray(pages[1] + 28, pages[1] + 36)), 'OpusTags');
    const last = new DataView(file.buffer, pages[2]);
    assert.equal(file[pages[2] + 5], 4, 'the audio page is the last page');
    assert.equal(last.getBigInt64(6, true), 312n + 1920n, 'granule counts pre-skip and both packets');
});

test('WAV keeps both channels and MP3 through lamejs yields MPEG frames sized by the quality step', () => {
    const stereo = tone(0.05, 44100, 2), wav = new DataView(Export.encodeWav(stereo));
    assert.equal(wav.getUint16(22, true), 2, 'two channels');
    assert.equal(wav.getUint32(40, true), stereo.length * 4, 'data size covers both channels at 16 bits');
    const lame = Export.loadLame(require);
    const low = new Uint8Array(Export.encodeMp3(tone(0.5), Export.bitrateFor('mp3', 1), lame)), high = new Uint8Array(Export.encodeMp3(tone(0.5), Export.bitrateFor('mp3', 10), lame));
    assert.equal(low[0], 0xff, 'frame sync');
    assert.equal(low[1] & 0xe0, 0xe0);
    assert.ok(high.length > low.length * 3, 'a higher quality step spends more bits');
    assert.equal(Export.bitrateFor('ogg', 10), 192);
    assert.equal(Export.bitrateFor('wav', 5), 0);
});

test('album art: a FLAC PICTURE block after the comments, an ID3 cover before MP3 frames, an Ogg picture comment over several pages', () => {
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    const rate = 8000, n = 4000, ch = [new Float32Array(n)];
    for (let i = 0; i < n; i++) ch[0][i] = 0.2 * Math.sin(i / 5);
    const buf = { sampleRate: rate, length: n, numberOfChannels: 1, getChannelData: c => ch[c] };
    const cover = { bytes: new Uint8Array([0xff, 0xd8, 1, 2, 3, 0xff, 0xd9]), mime: 'image/jpeg', width: 2, height: 3 };
    const flac = new Uint8Array(X.encodeFlac(buf, { start: 10, length: 100 }, cover));
    // STREAMINFO (34), VORBIS_COMMENT not last, then PICTURE (type 6) last
    let at = 4 + 4 + 34;
    assert.equal(flac[at] & 0x7f, 4); assert.equal(flac[at] & 0x80, 0);
    at += 4 + ((flac[at + 1] << 16) | (flac[at + 2] << 8) | flac[at + 3]);
    assert.equal(flac[at], 0x86, 'PICTURE, the last block');
    const pic = X.pictureBlock(cover), view = new DataView(pic.buffer);
    assert.equal(view.getUint32(0), 3, 'front cover');
    assert.deepEqual([...pic.subarray(pic.length - 7)], [...cover.bytes]);
    const id3 = X.id3Cover(cover);
    assert.equal(String.fromCharCode(...id3.subarray(0, 3)), 'ID3'); assert.equal(String.fromCharCode(...id3.subarray(10, 14)), 'APIC');
    // A 200 KB picture comment runs over continued pages; the runtime's reader joins them.
    const big = 'METADATA_BLOCK_PICTURE=' + Buffer.from(X.pictureBlock({ bytes: new Uint8Array(200000), width: 1, height: 1 })).toString('base64');
    const pages = X.oggOpusFile([{ data: new Uint8Array([0xf8, 0xff, 0xfe]), samples: 960 }], { channels: 1, comments: ['LOOPSTART=5', 'LOOPLENGTH=7', big] });
    const bytes = new Uint8Array(pages), list = [];
    for (let at = 0; at + 27 <= bytes.length;) {
        const segs = bytes[at + 26], lacing = bytes.subarray(at + 27, at + 27 + segs), size = lacing.reduce((s, v) => s + v, 0);
        list.push({ flags: bytes[at + 5], granule: new DataView(bytes.buffer, at + 6, 8).getBigInt64(0, true), lacing, body: bytes.subarray(at + 27 + segs, at + 27 + segs + size) });
        at += 27 + segs + size;
    }
    const tags = list.slice(1, -1);
    assert.ok(tags.length >= 5, 'several pages');
    assert.ok(tags.slice(1).every(p => p.flags & 1), 'each after the first continues the packet');
    assert.ok(tags.slice(0, -1).every(p => p.granule === -1n) && tags[tags.length - 1].granule === 0n);
    // Joined as the runtime's _readOggPackets joins segments: one OpusTags packet holding the loop and the picture.
    const packet = Buffer.concat(tags.map(p => Buffer.from(p.body))).toString('latin1');
    assert.ok(packet.startsWith('OpusTags') && packet.includes('LOOPSTART=5') && packet.includes('LOOPLENGTH=7') && packet.endsWith(big.slice(-20)));
});

test('16-bit samples survive a round trip as the browser decodes them (n / 32768 below zero, n / 32767 above)', () => {
    const X = require('../src/forge/SoundEffectGenerator/AudioExport.js');
    const ints = [-32768, -12345, -1, 0, 1, 12345, 16592, 18231, 32767], data = new Float32Array(ints.map(n => n < 0 ? n / 32768 : n / 32767));
    const bytes = new Uint8Array(X.encodeWav({ sampleRate: 8000, length: data.length, numberOfChannels: 1, getChannelData: () => data }));
    const at = Buffer.from(bytes).indexOf('data') + 8, view = new DataView(bytes.buffer);
    const back = []; for (let i = 0; i < ints.length; i++) back.push(view.getInt16(at + i * 2, true));
    assert.deepEqual(back, ints);
});

// Owner, 2026-12-13: a seamless loop saved as MP3 had "a slight silence for a split second" at its end or start.
// Measured: an MP3 from lamejs decodes with 1105 samples before the sound and padding after; the loop is written as
// TXXX LOOPSTART/LOOPLENGTH past that padding, where the game reads an MP3's loop.
test('an MP3 loop carries TXXX loop points past the encoder padding', () => {
    const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
    const scope = { TextEncoder, TextDecoder, Uint8Array, DataView, console };
    scope.window = scope; scope.globalThis = scope;
    vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'src/forge/SoundEffectGenerator/AudioExport.js'), 'utf8'), scope);
    const X = scope.RRAudioExport;
    assert.equal(X.MP3_DELAY, 1105);
    const tag = X.id3Tag(null, { start: X.MP3_DELAY, length: 96000 }), text = Buffer.from(tag).toString('latin1');
    assert.equal(text.slice(0, 3), 'ID3');
    assert.match(text, /TXXX[\s\S]{6}\0LOOPSTART\x001105/);
    assert.match(text, /TXXX[\s\S]{6}\0LOOPLENGTH\x0096000/);
    assert.equal(X.id3Tag(null, null), null, 'nothing to say: no tag');
    // The game's own reader finds them.
    const io = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime/reactor_core_io.js'), 'utf8');
    assert.match(io, /if \(text\.name === "LOOPSTART"\)/);
});
