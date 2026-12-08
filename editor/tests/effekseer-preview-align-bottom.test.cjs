const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');
const sprites = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_sprites.js'), 'utf8');
const playback = source.slice(source.indexOf('    setupEffekseerAnimationPlayback(animation, expectedGeneration'),
    source.indexOf('    showEffectFilePicker(animation, container) {'));
const drawEffect = playback.slice(playback.indexOf('const drawEffect = () => {'),
    playback.indexOf('\n        };', playback.indexOf('const drawEffect = () => {')));

function preview() {
    const DatabaseAnimationEditor = vm.runInNewContext(`${source}\nDatabaseAnimationEditor;`, {
        console: { log() {}, debug() {}, warn() {}, error() {} },
        RRAssetFiles: {
            basename: value => path.basename(String(value)),
            isBigCharacter: value => /^\$/.test(path.basename(String(value)))
        }
    });
    return Object.create(DatabaseAnimationEditor.prototype);
}

test('the game centres an Effekseer animation on its target\'s middle, or on its feet under Align to Bottom', () => {
    assert.match(sprites, /const bottom = !!this\._animation\.alignBottom;[\s\S]{0,400}new Point\(0, bottom \? 0 : -sprite\.height \/ 2\)/);
    // A Screen animation ignores its targets.
    assert.match(sprites, /if \(this\._animation\.displayType === 2\) \{[\s\S]{0,300}pos\.x = Graphics\.width \/ 2;\s*pos\.y = Graphics\.height \/ 2;/);
});

test('the preview centres the effect on the target\'s middle, or its feet under Align to Bottom', () => {
    const editor = preview();
    editor._previewTargetEnabled = true;
    editor._previewTargetBattlerName = 'Slime';
    editor._previewTargetImg = { complete: true, naturalWidth: 200, naturalHeight: 100 };
    const canvas = { width: 960, height: 540 };

    // The battler stands with its middle at 65% of the canvas: 351, feet at 401.
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 0 }, canvas) }, { x: 480, y: 351 });
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 0, alignBottom: false }, canvas) }, { x: 480, y: 351 });
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 0, alignBottom: true }, canvas) }, { x: 480, y: 401 });
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 1, alignBottom: true }, canvas) }, { x: 480, y: 401 });
    // Screen: the middle of the canvas, whatever the box says.
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 2, alignBottom: true }, canvas) }, { x: 480, y: 270 });

    // No target shown: nothing to align to, the middle of the canvas as before.
    editor._previewTargetEnabled = false;
    assert.deepEqual({ ...editor._effekseerPreviewAnchor({ displayType: 0, alignBottom: true }, canvas) }, { x: 480, y: 270 });
});

test('the offset moves it in screen pixels, down for a positive Y, as in the game and in RPG Maker MZ', () => {
    assert.match(sprites, /x: pos\.x \+ \(this\._animation\.offsetX \|\| 0\),\s*y: pos\.y \+ \(this\._animation\.offsetY \|\| 0\),/);
    const editor = preview();
    editor._previewTargetEnabled = true;
    editor._previewTargetBattlerName = 'Slime';
    editor._previewTargetImg = { complete: true, naturalWidth: 200, naturalHeight: 100 };
    const canvas = { width: 960, height: 540 };
    // A 1080-pixel screen on a 540-pixel canvas: a game pixel is half a canvas pixel.
    assert.deepEqual({ ...editor._effekseerPreviewPoint({ alignBottom: true, offsetX: 20, offsetY: -36 }, canvas, 1080) }, { x: 490, y: 383 });
    assert.deepEqual({ ...editor._effekseerPreviewPoint({ offsetY: 30 }, canvas, 540) }, { x: 480, y: 381 });
    assert.deepEqual({ ...editor._effekseerPreviewPoint({}, canvas, 540) }, { x: 480, y: 351 });
    // The effect itself stays at the origin, as the game leaves it (updateEffectGeometry).
    assert.match(sprites, /this\.forEachEffectHandle\(handle => \{\s*handle\.setLocation\(0, 0, 0\);/);
    assert.match(playback, /const applyHandleParams = \(target\) => \{[\s\S]{0,700}target\.setLocation\(0, 0, 0\);/);
    assert.doesNotMatch(source, /offsetScale/);
});

test('the effect is drawn in a viewport centred on that point, the backdrop for distortion captured there', () => {
    assert.match(drawEffect, /const place = editorSelf\._effekseerPreviewPoint\(animation, canvas, screenHeight\);/);
    assert.match(drawEffect, /const view = editorSelf\._effekseerPreviewViewport\(place, canvas\);\s*const placeEffect = \(\) => gl\.viewport\(view\.x, view\.y, view\.side, view\.side\);/);
    assert.match(drawEffect, /editorSelf\._capturePreviewBackdrop\(gl, effekseerContext, view, canvas\)/);
    assert.match(drawEffect, /ReactorBattleData\.effekseerProjection\(view\.side, view\.side, screenHeight, canvas\.height \/ screenHeight\)/);
    // The backdrop is blitted across the whole canvas before the viewport moves.
    assert.ok(drawEffect.indexOf('_blitPreviewBackground') < drawEffect.indexOf('const place'));
    // Plain and HDR: the HDR light buffer sets its own viewport when bound, so it is placed inside the pass.
    assert.match(drawEffect, /placeEffect\(\);\s*if \(!hdr\) effekseerContext\.beginDraw\(\);/);
    assert.match(drawEffect, /RRHdrPreview\.draw\([\s\S]*?\(\) => \{\s*(\/\/[^\n]*\s*)*placeEffect\(\);\s*effekseerContext\.beginDraw\(\);/);
});

test("the viewport is the game's square, twice the screen's height, so an offset effect is not cut at half the canvas", () => {
    // The game's side: twice the screen's height (Sprite_Animation.effekseerViewportSide).
    assert.match(sprites, /Sprite_Animation\.effekseerViewportSide = function\(height\) \{\s*if \(height > 0\) return height \* 2;/);
    const editor = preview();
    const canvas = { width: 960, height: 540 };
    // GL counts y from the bottom: a point 351 down a 540 canvas is 189 up.
    assert.deepEqual({ ...editor._effekseerPreviewViewport({ x: 480, y: 351 }, canvas) }, { x: -60, y: -351, side: 1080 });
    assert.deepEqual({ ...editor._effekseerPreviewViewport({ x: 480, y: 270 }, canvas) }, { x: -60, y: -270, side: 1080 });
    // Wherever the point is, each edge is a screen's height (the canvas's) from it, as in the game;
    // a canvas-sized viewport put the side edges half a canvas width away and the top and bottom half a height.
    const moved = editor._effekseerPreviewViewport({ x: 680, y: 200 }, canvas);
    assert.deepEqual({ ...moved }, { x: 680 - 540, y: (540 - 200) - 540, side: 1080 });
    // The effect-file preview draws through the same square.
    assert.match(source, /const view = this\._effekseerPreviewViewport\(place, previewCanvas\);\s*const placeEffect = \(\) => previewGL\.viewport\(view\.x, view\.y, view\.side, view\.side\);/);
    assert.match(source, /ReactorBattleData\.effekseerProjection\(view\.side, view\.side, screenHeight, previewCanvas\.height \/ screenHeight\)/);
});

test('the backdrop past the canvas repeats its edges, as the game captures it', () => {
    const editor = preview();
    const calls = [];
    const record = name => (...args) => { calls.push([name, ...args]); return { name }; };
    const gl = new Proxy({}, { get: (target, key) => typeof key === 'string' && /^[A-Z_0-9]+$/.test(key) ? key : record(key) });
    const blit = { program: 'p', buffer: 'b', aPos: 0, uTex: 'uTex', uUvRect: 'uUvRect', texture: 'backdrop' };
    editor._effekseerPreviewBlits = new Map([[gl, blit]]);
    const context = { captureBackground: record('capture') };
    const canvas = { width: 960, height: 540 };
    editor._capturePreviewBackdrop(gl, context, { x: -60, y: -351, side: 1080 }, canvas);
    const names = calls.map(call => call[0]);
    // A square of its own, the backdrop drawn across it with a clamped texture, captured whole.
    assert.ok(calls.some(call => call[0] === 'texImage2D' && call[4] === 1080 && call[5] === 1080));
    assert.ok(calls.some(call => call[0] === 'texParameteri' && call[2] === 'TEXTURE_WRAP_S' && call[3] === 'CLAMP_TO_EDGE'));
    const uv = calls.find(call => call[0] === 'uniform4f' && call[1] === 'uUvRect');
    assert.deepEqual(uv.slice(2), [-60 / 960, -351 / 540, 1080 / 960, 1080 / 540]);
    assert.ok(names.indexOf('drawArrays') < names.indexOf('capture'));
    assert.deepEqual(calls.find(call => call[0] === 'capture').slice(1), [0, 0, 1080, 1080]);
    // The blit is put back to the whole texture, and the canvas bound again.
    assert.deepEqual(calls.filter(call => call[0] === 'uniform4f').pop().slice(2), [0, 0, 1, 1]);
    assert.deepEqual(calls.filter(call => call[0] === 'bindFramebuffer').pop().slice(1), ['FRAMEBUFFER', null]);
    // With no blit to draw from, a plain capture of the square.
    calls.length = 0;
    editor._effekseerPreviewBlits = new Map();
    editor._capturePreviewBackdrop(gl, context, { x: -60, y: -351, side: 1080 }, canvas);
    assert.deepEqual(calls, [['capture', -60, -351, 1080, 1080]]);
    // The ordinary blit draws the whole texture.
    assert.match(source, /gl\.uniform1i\(blit\.uTex, 0\);\s*\/\/[^\n]*\s*gl\.uniform4f\(blit\.uUvRect, 0, 0, 1, 1\);\s*gl\.pixelStorei/);
});

test('a paused frame is drawn again when the backdrop or the target changes', () => {
    assert.match(source, /this\._drawPreviewBackground\(bgCtx, this\._previewBgCanvas\);\s*\}\s*this\._redrawPausedEffect\?\.\(\);/);
    assert.match(playback, /this\._redrawPausedEffect = \(\) => \{\s*if \(!frameCounter\.isConnected \|\| !isPaused [^\n]*\) return;\s*drawEffect\(\);/);
    assert.match(playback, /editorSelf\._redrawPausedEffect = null;/);
});
