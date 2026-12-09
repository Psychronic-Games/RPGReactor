'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const ROOT = path.resolve(__dirname, '..', '..');
const CORE_IO = path.join(ROOT, 'runtime', 'reactor_core_io.js');
const CREATOR = path.join(ROOT, 'runtime', 'reactor_character_creator.js');
const MAIN_JS = path.join(ROOT, 'editor', 'src', 'main.js');
const INDEX_HTML = path.join(ROOT, 'editor', 'index.html');

function makeOggPacket(magicStr) {
    const payload = Buffer.from(magicStr, 'ascii');
    const hdr = Buffer.alloc(28 + payload.length);
    hdr.write('OggS', 0, 'ascii');
    hdr[26] = 1; // 1 segment
    hdr[27] = payload.length;
    payload.copy(hdr, 28);
    return hdr.buffer.slice(hdr.byteOffset, hdr.byteOffset + hdr.byteLength);
}

describe('Forge audit: runtime Ogg Opus fallback and Character Creator fixes', () => {
    it('WebAudio._isOggOpus detects Ogg Opus and skips VorbisDecoder', () => {
        const src = fs.readFileSync(CORE_IO, 'utf8');
        const idxStart = src.indexOf('WebAudio._isOggOpus = function');
        const idxEnd = src.indexOf('WebAudio.prototype._onDecode =', idxStart);
        assert.ok(idxStart > 0 && idxEnd > idxStart, 'WebAudio._isOggOpus block present');

        let decodedNative = 0;
        let sentVorbis = 0;
        let destroyed = 0;
        const sandbox = {
            Uint8Array,
            WebAudio: function() {},
        };
        sandbox.WebAudio._context = {
            decodeAudioData: () => {
                decodedNative++;
                return Promise.resolve({ duration: 1 });
            }
        };
        vm.runInNewContext(src.slice(idxStart, idxEnd), sandbox);

        const opus = makeOggPacket('OpusHead');
        const vorbis = makeOggPacket('\x01vorbis');
        assert.equal(sandbox.WebAudio._isOggOpus(opus), true);
        assert.equal(sandbox.WebAudio._isOggOpus(vorbis), false);
        assert.equal(sandbox.WebAudio._isOggOpus(new ArrayBuffer(8)), false);

        const inst = new sandbox.WebAudio();
        inst._shouldUseDecoder = () => true;
        inst._decoder = { send: () => { sentVorbis++; } };
        inst._destroyDecoder = () => { destroyed++; inst._decoder = null; };
        inst._onDecode = () => {};
        inst._onError = () => {};
        inst._isLoaded = true;

        inst._decodeAudioData(vorbis);
        assert.equal(sentVorbis, 1);
        assert.equal(decodedNative, 0);

        inst._decodeAudioData(opus);
        assert.equal(sentVorbis, 1);
        assert.equal(destroyed, 1);
        assert.equal(decodedNative, 1);
    });

    it('ReactorCharacters.worker.onerror terminates failed worker before clearing it', () => {
        const src = fs.readFileSync(CREATOR, 'utf8');
        let terminated = 0;
        const fakeWorker = { terminate() { terminated++; }, postMessage() {} };
        const fnStart = src.indexOf('ReactorCharacters.worker = function()');
        const fnEnd = src.indexOf('ReactorCharacters.ask = function', fnStart);
        assert.ok(fnStart > 0 && fnEnd > fnStart);

        const sandbox = {
            Map,
            Error,
            Worker: function() { return fakeWorker; },
            ReactorCharacters: { WORKER: 'w.js' },
        };
        vm.runInNewContext(src.slice(fnStart, fnEnd), sandbox);
        const w = sandbox.ReactorCharacters.worker();
        assert.equal(w, fakeWorker);
        let rejected = null;
        sandbox.ReactorCharacters._calls.set(1, { resolve() {}, reject(e) { rejected = e; } });
        w.onerror({ message: 'boom' });
        assert.equal(terminated, 1);
        assert.equal(sandbox.ReactorCharacters._worker, null);
        assert.match(rejected.message, /boom/);
    });

    it('ReactorCharacterStudio preserves Slimefolk plan and new species traits across in-flight edits', async () => {
        const src = fs.readFileSync(CREATOR, 'utf8');
        const clsStart = src.indexOf('class ReactorCharacterStudio');
        const clsEnd = src.indexOf('// The creator\'s windows', clsStart);
        assert.ok(clsStart > 0 && clsEnd > clsStart);

        let resolveAsk;
        const sandbox = {
            Set, Map, Promise, JSON, Object, Math, Array, Number,
            clearTimeout, setTimeout,
            rrText: s => s,
            ReactorCharacters: {
                config: () => ({}),
                rules: () => ({}),
                profile: () => ({}),
                ask: () => new Promise(res => { resolveAsk = res; }),
            },
        };
        vm.runInNewContext(src.slice(clsStart, clsEnd) + '\nglobalThis.Studio = ReactorCharacterStudio;', sandbox);

        const studio = new sandbox.Studio();
        studio.recipe = { plan: 'human', species: 'human', skin: '#f0c8a8', shapes: { height: 0 }, outfit: [] };
        studio.rules = {};
        studio.show = async () => {};
        studio.status = () => {};
        studio.request = { species: 'slimefolk' };

        const buildPromise = studio.rebuild();
        // User nudges a human slider while slimefolk switch is in flight
        studio.setValue('shapes.height', 0.4);
        resolveAsk({
            recipe: { plan: 'slime', species: 'slimefolk', skin: '#44ccaa', shapes: {}, outfit: [] },
            glb: new ArrayBuffer(0),
        });
        await buildPromise;

        assert.equal(studio.recipe.plan, 'slime');
        assert.equal(studio.recipe.species, 'slimefolk');
        assert.equal(studio.recipe.skin, '#44ccaa');
        assert.equal(studio.recipe.shapes.height, undefined);

        // Same-plan species switch (human -> elf) preserves elf traits AND replays only the explicitly edited path
        studio.recipe = { plan: 'human', species: 'human', skin: '#f0c8a8', eyes: { color: '#336699' }, shapes: { height: 0 }, outfit: [] };
        studio.request = { species: 'elf' };
        const elfBuild = studio.rebuild();
        studio.setValue('shapes.height', 0.25);
        resolveAsk({
            recipe: { plan: 'human', species: 'elf', skin: '#ffe8d6', eyes: { color: '#44aa66' }, features: { ears: 'pointed' }, shapes: { height: 0 }, outfit: [] },
            glb: new ArrayBuffer(0),
        });
        await elfBuild;

        assert.equal(studio.recipe.species, 'elf');
        assert.equal(studio.recipe.skin, '#ffe8d6');
        assert.equal(studio.recipe.eyes.color, '#44aa66');
        assert.equal(studio.recipe.features.ears, 'pointed');
        assert.equal(studio.recipe.shapes.height, 0.25);
    });

    it('ReactorCharacterStudio.show disposes template if closed and disposes unused template materials', async () => {
        const src = fs.readFileSync(CREATOR, 'utf8');
        const clsStart = src.indexOf('class ReactorCharacterStudio');
        const clsEnd = src.indexOf('// The creator\'s windows', clsStart);

        let matDisposed = 0;
        let geoDisposed = 0;
        const makeTemplate = () => ({
            traverse(fn) {
                fn({
                    isMesh: true,
                    geometry: { dispose() { geoDisposed++; } },
                    material: { dispose() { matDisposed++; } },
                });
            },
            __reactorClips: [],
        });

        let resolveTemplate;
        const sandbox = {
            Set, Map, Promise, JSON, Object, Math, Array, Number,
            THREE: {
                Box3: class { setFromObject() { this.min = { y: 0 }; this.max = { y: 1.8 }; return this; } },
                AnimationMixer: class { clipAction() { return { play() {} }; } },
            },
            Reactor3D: {
                cloneModelTemplate: () => ({ position: { y: 0 }, __reactorClips: [] }),
            },
            ReactorCharacters: {
                config: () => ({}),
                rules: () => ({}),
                profile: () => ({}),
                template: () => new Promise(res => { resolveTemplate = res; }),
            },
        };
        vm.runInNewContext(src.slice(clsStart, clsEnd) + '\nglobalThis.Studio = ReactorCharacterStudio;', sandbox);

        // Case 1: closed while template is awaiting -> whole template disposed
        const s1 = new sandbox.Studio();
        const p1 = s1.show({ glb: new ArrayBuffer(0) });
        s1.closed = true;
        resolveTemplate(makeTemplate());
        await p1;
        assert.equal(geoDisposed, 1);
        assert.equal(matDisposed, 1);

        // Case 2: open -> only template's unused materials disposed (geometry shared with clone)
        geoDisposed = 0;
        matDisposed = 0;
        const s2 = new sandbox.Studio();
        s2.scene = { add() {}, remove() {} };
        s2.camera = { position: { set() {} }, lookAt() {} };
        const p2 = s2.show({ glb: new ArrayBuffer(0) });
        resolveTemplate(makeTemplate());
        await p2;
        assert.equal(geoDisposed, 0);
        assert.equal(matDisposed, 1);
    });

    it('ReactorCharacters.leave restores actor name and face after openName', () => {
        const src = fs.readFileSync(CREATOR, 'utf8');
        const fnStart = src.indexOf('ReactorCharacters.finish = function()');
        const fnEnd = src.indexOf('// ---- Building a character ----', fnStart);
        assert.ok(fnStart > 0 && fnEnd > fnStart);

        const actor = {
            _name: 'Hero',
            _faceName: 'Actor1',
            _faceIndex: 2,
            name() { return this._name; },
            faceName() { return this._faceName; },
            faceIndex() { return this._faceIndex; },
            setName(n) { this._name = n; },
            setFaceImage(fn, fi) { this._faceName = fn; this._faceIndex = fi; },
        };
        const sandbox = {
            SceneManager: { pop() {}, goto() {} },
            ReactorCharacters: {
                starting: false,
                settle() {},
                _savedActor: { actor, name: 'Hero', faceName: 'Actor1', faceIndex: 2 },
            },
        };
        vm.runInNewContext(src.slice(fnStart, fnEnd), sandbox);

        actor.setName('TempName');
        actor.setFaceImage('Character-preview', 0);
        sandbox.ReactorCharacters.leave();

        assert.equal(actor.name(), 'Hero');
        assert.equal(actor.faceName(), 'Actor1');
        assert.equal(actor.faceIndex(), 2);
        assert.equal(sandbox.ReactorCharacters._savedActor, null);
    });

    it('Sprite_AnimationMV derives cellSize from 5-column sheet width (>192x192 supported)', () => {
        const spritesSrc = fs.readFileSync(path.join(ROOT, 'runtime', 'reactor_sprites.js'), 'utf8');
        const start = spritesSrc.indexOf('Sprite_AnimationMV.sheetCellSize = function');
        const end = spritesSrc.indexOf('Sprite_AnimationMV.prototype.processTimingData', start);
        assert.ok(start > 0 && end > start, 'Sprite_AnimationMV.sheetCellSize present');

        const sandbox = { Math, Sprite_Animation: { prototype: {} }, Sprite_AnimationMV: function() {} };
        vm.runInNewContext(spritesSrc.slice(start, end), sandbox);

        assert.equal(sandbox.Sprite_AnimationMV.sheetCellSize({ width: 960 }), 192);
        assert.equal(sandbox.Sprite_AnimationMV.sheetCellSize({ width: 1280 }), 256);
        assert.equal(sandbox.Sprite_AnimationMV.sheetCellSize({ width: 2560 }), 512);
        assert.equal(sandbox.Sprite_AnimationMV.sheetCellSize({ width: 0 }), 192);
        assert.equal(sandbox.Sprite_AnimationMV.sheetCellSize(null), 192);

        const anim = new sandbox.Sprite_AnimationMV();
        anim._bitmap1 = { width: 1280, height: 1536 }; // 5x6 grid of 256x256
        anim._bitmap2 = { width: 2560, height: 2560 }; // 5x5 grid of 512x512
        anim._hue1 = 0;
        anim._hue2 = 0;
        anim._mirror = false;

        let framed = null;
        const sprite = {
            scale: { x: 1, y: 1 },
            setHue() {},
            setFrame(sx, sy, w, h) { framed = [sx, sy, w, h]; },
        };
        anim.updateCellSprite(sprite, [7, 0, 0, 100, 0, 0, 255, 0]);
        assert.deepEqual(framed, [2 * 256, 1 * 256, 256, 256]);

        anim.updateCellSprite(sprite, [106, 0, 0, 100, 0, 0, 255, 0]);
        assert.deepEqual(framed, [1 * 512, 1 * 512, 512, 512]);
    });

    it('editor/src/main.js listens for rr-models-changed and editor/index.html uses pathToFileURL for GIF worker', () => {
        const mainSrc = fs.readFileSync(MAIN_JS, 'utf8');
        assert.match(mainSrc, /addEventListener\('rr-models-changed'/);
        assert.match(mainSrc, /RREventPreviewModels\.clear\(\)/);
        assert.match(mainSrc, /refreshMap3DView\?\.\(\)/);

        const htmlSrc = fs.readFileSync(INDEX_HTML, 'utf8');
        assert.match(htmlSrc, /pathToFileURL\(worker\)\.href/);
    });
});
