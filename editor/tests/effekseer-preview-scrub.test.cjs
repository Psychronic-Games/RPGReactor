const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const runtime = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_sprites.js'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');
const playback = source.slice(source.indexOf('    setupEffekseerAnimationPlayback(animation, expectedGeneration'),
    source.indexOf('    showEffectFilePicker(animation, container) {'));

test('an Effekseer animation shows Pause, a scrubber with frame steps, and the timing frame out of the last', () => {
    // Only for Effekseer: a sprite animation's preview keeps its own controls.
    assert.match(source, /\$\{isEffekseer \? `\s*<button id="animation-pause-btn" disabled/);
    assert.match(source, /\$\{isEffekseer \? `[\s\S]{0,200}id="animation-scrub-row"[\s\S]{0,400}id="animation-step-back-btn"[\s\S]{0,800}id="animation-scrub-marks"[\s\S]{0,300}type="range" id="animation-scrub"[\s\S]{0,400}id="animation-step-fwd-btn"/);
    // The timings' frames are drawn as marks along it.
    assert.match(playback, /marks\.replaceChildren\(\.\.\.\[\.\.\.new Set\(timingFrames\(\)\)\]/);
    assert.match(playback, /\$\{tt\('Frame:'\)\} \$\{shownFrame\(\)\} \/ \$\{lastFrame\(\)\}\$\{lengthOpen \? '\+' : ''\}/);
    // Numbered as SE & Flash Timings are: the picture after n ticks is timing frame n - 1,
    // as in the game, where updateMain runs _frameIndex's timings before counting it.
    assert.match(playback, /const shownFrame = \(\) => Math\.max\(0, currentFrame - 1\)/);
    assert.match(playback, /const advanceEffekseerTick = \(silent = false\) => \{\s*if \(!silent\) playSE\(currentFrame\);[\s\S]{0,700}?effekseerContext\.update\(\);\s*currentFrame\+\+;/);
    assert.match(runtime, /Sprite_Animation\.prototype\.updateMain = function\(\) \{\s*this\.processSoundTimings\(\);\s*this\.processFlashTimings\(\);\s*this\._frameIndex\+\+;/);
    assert.match(playback, /requestSeek\(Number\(scrubber\.value\) \+ 1\)/);
    assert.match(playback, /const lastFrame = \(\) => Math\.max\(lengthFrames - 2, \.\.\.timingFrames\(\), 0\)/);
});

test('every seeded play starts after a fixed-seed primer pass, so a replay draws what playback drew', () => {
    // Measured in the editor: with the seed alone, a replay of frame N differed from
    // playback at frame N, because Effekseer's pool order (left by the previous play)
    // decides which particle draws which random number.
    const start = playback.slice(playback.indexOf('const startHandle = () => {'));
    const body = start.slice(0, start.indexOf('};'));
    assert.ok(body.indexOf('runPass(lengthFrames)') >= 0, 'startHandle primes the pool');
    assert.ok(body.indexOf('runPass(lengthFrames)') < body.indexOf('effekseerContext.play(effect)'), 'before playing');
    assert.match(body, /handle\.setRandomSeed\(playSeed\)/);
    assert.match(playback, /const runPass = \(ticks\) => \{[\s\S]{0,200}pass\.setRandomSeed\(PRIMER_SEED\)/);
    // The length probe is the same pass, so it reads the same length each time.
    assert.match(playback, /const measureLength = \(\) => \{[\s\S]{0,300}const ticked = runPass\(1800\)/);
    // Both playback and a seek begin through startHandle; play draws a fresh seed.
    assert.match(playback, /playSeed = newSeed\(\);\s*const params = startHandle\(\);/);
});

test('a seek pauses, replays only to go back, draws once, and only a single step forward is heard', () => {
    const seek = playback.slice(playback.indexOf('const seekTo = (target, replay = false) => {'));
    const body = seek.slice(0, seek.indexOf('\n        };'));
    assert.match(body, /if \(replay \|\| !handle \|\| target < currentFrame\) \{/);
    assert.match(body, /const heard = !replay && handle && target === currentFrame \+ 1;/);
    assert.match(body, /while \(currentFrame < target\) advanceEffekseerTick\(!heard\);/);
    assert.match(body, /isPaused = true;[\s\S]*drawEffect\(\);/);
    // The render loop holds while paused, and Play resumes where it stands.
    assert.match(playback, /if \(!isPlaying \|\| isPaused \|\| !effekseerContext \|\| !gl\) \{/);
    assert.match(playback, /if \(isPlaying && isPaused\) \{\s*isPaused = false;\s*lastTime = Date\.now\(\);\s*accumulator = 0;/);
});

test('"+ Add" in SE & Flash Timings starts at the frame the Effekseer preview shows', () => {
    assert.match(source, /const previewFrame = this\._previewTimingFrame\?\.\(\);[\s\S]{0,200}timing-frame'\)\.value = Number\.isFinite\(previewFrame\) \? Math\.max\(frameBase, previewFrame\) : frameBase;/);
    assert.match(playback, /this\._previewTimingFrame = \(\) => \(isPlaying \? shownFrame\(\) : null\);/);
    assert.match(playback, /editorSelf\._previewTimingFrame = null;/);
});
