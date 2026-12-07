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
    assert.match(drawEffect, /const viewX = Math\.round\(place\.x - canvas\.width \/ 2\);\s*const viewY = Math\.round\(\(canvas\.height - place\.y\) - canvas\.height \/ 2\);/);
    assert.match(drawEffect, /captureBackground\(viewX, viewY, canvas\.width, canvas\.height\)/);
    // The backdrop is blitted across the whole canvas before the viewport moves.
    assert.ok(drawEffect.indexOf('_blitPreviewBackground') < drawEffect.indexOf('const place'));
    // Plain and HDR: the HDR light buffer sets its own viewport when bound, so it is placed inside the pass.
    assert.match(drawEffect, /placeEffect\(\);\s*if \(!hdr\) effekseerContext\.beginDraw\(\);/);
    assert.match(drawEffect, /RRHdrPreview\.draw\([\s\S]*?\(\) => \{\s*(\/\/[^\n]*\s*)*placeEffect\(\);\s*effekseerContext\.beginDraw\(\);/);
});

test('a paused frame is drawn again when the backdrop or the target changes', () => {
    assert.match(source, /this\._drawPreviewBackground\(bgCtx, this\._previewBgCanvas\);\s*\}\s*this\._redrawPausedEffect\?\.\(\);/);
    assert.match(playback, /this\._redrawPausedEffect = \(\) => \{\s*if \(!frameCounter\.isConnected \|\| !isPaused [^\n]*\) return;\s*drawEffect\(\);/);
    assert.match(playback, /editorSelf\._redrawPausedEffect = null;/);
});
