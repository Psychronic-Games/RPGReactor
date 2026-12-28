const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const managers = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_managers.js'), 'utf8');
const sprites = fs.readFileSync(path.join(__dirname, '..', '..', 'runtime', 'reactor_sprites.js'), 'utf8');
const source = fs.readFileSync(path.join(__dirname, '..', 'src', 'database', 'DatabaseAnimationEditor.js'), 'utf8');
const playback = source.slice(source.indexOf('    setupEffekseerAnimationPlayback(animation, expectedGeneration'),
    source.indexOf('    showEffectFilePicker(animation, container) {'));
const fn = (name) => {
    const start = playback.indexOf(`const ${name} = `);
    assert.ok(start >= 0, name);
    return playback.slice(start, playback.indexOf('\n        };', start));
};

test('an Effekseer animation shows Pause, a scrubber with frame steps and timing marks, and the frame out of the last', () => {
    // Only for Effekseer: a sprite animation's preview keeps its own controls.
    assert.match(source, /\$\{isEffekseer \? `\s*<button id="animation-pause-btn" disabled/);
    assert.match(source, /\$\{isEffekseer \? `[\s\S]{0,200}id="animation-scrub-row"[\s\S]{0,400}id="animation-step-back-btn"[\s\S]{0,800}id="animation-scrub-marks"[\s\S]{0,300}type="range" id="animation-scrub"[\s\S]{0,400}id="animation-step-fwd-btn"/);
    assert.match(fn('updateCounter'), /\$\{tt\('Frame:'\)\} \$\{currentFrame\} \/ \$\{last\}\$\{lengthOpen \? '\+' : ''\}/);
    assert.match(fn('updateCounter'), /marks\.replaceChildren\(\.\.\.\[\.\.\.new Set\(timingFrames\(\)\)\]/);
    assert.match(playback, /scrubber\?\.addEventListener\('input', \(\) => requestSeek\(Number\(scrubber\.value\)\)\)/);
    // Every timing edit re-renders the list, which refreshes the marks and the last frame.
    assert.match(source, /populateTimingsList\(animation\) \{\s*this\._refreshPreviewTimings\?\.\(\);/);
    // The controls follow playback (the step back is live while it plays).
    assert.match(playback, /updateCounter\(\);\s*syncControls\(\);\s*drawEffect\(\);/);
});

test('frames are numbered as the game fires timings: the picture after n effect steps is timing frame n', () => {
    // The game steps every effect before the scene, where the animation fires
    // _frameIndex's timings and counts it.
    assert.match(managers, /SceneManager\.updateMain = function\(\) \{[\s\S]{0,300}this\.updateEffekseer\(\);\s*this\.changeScene\(\);\s*this\.updateScene\(\);/);
    assert.match(sprites, /Sprite_Animation\.prototype\.updateMain = function\(\) \{\s*this\.processSoundTimings\(\);\s*this\.processFlashTimings\(\);\s*this\._frameIndex\+\+;/);
    // The preview: step, count, then fire that frame's timings; frame 0's fire unstepped.
    assert.match(fn('advanceEffekseerTick'), /effekseerContext\.update\(\);\s*currentFrame\+\+;\s*return fireFrameTimings\(silent\);/);
    assert.match(fn('fireFrameTimings'), /if \(!silent\) playSE\(currentFrame\);[\s\S]*timing\?\.frame === currentFrame/);
    assert.match(fn('play'), /const params = startHandle\(\);[\s\S]{0,300}const redrawBackground = fireFrameTimings\(\);/);
    assert.match(fn('seekTo'), /currentFrame = 0;\s*startHandle\(\);\s*fireFrameTimings\(true\);/);
    assert.match(playback, /const lastFrame = \(\) => Math\.max\(lengthFrames - 1, \.\.\.timingFrames\(\), 0\)/);
});

test('every seeded play starts after a fixed-seed primer pass of a fixed length, so a replay draws what playback drew', () => {
    // Measured in the editor: with the seed alone, a replay of frame N differed from
    // playback at frame N, because Effekseer's pool order (left by the previous play)
    // decides which particle draws which random number.
    const body = fn('startHandle');
    assert.ok(body.indexOf('runPass(lengthFrames)') >= 0, 'startHandle primes the pool');
    assert.ok(body.indexOf('runPass(lengthFrames)') < body.indexOf('effekseerContext.play(effect)'), 'before playing');
    assert.match(body, /handle\.setRandomSeed\(playSeed\)/);
    assert.match(fn('beginPass'), /pass\.setRandomSeed\(PRIMER_SEED\)/);
    // Only the length probe has a time budget: a primer cut short by time would leave a different pool.
    assert.match(playback, /const runPass = ticks => \{\s*const pass = beginPass\(\);/);
    assert.doesNotMatch(fn('runPass'), /performance\.now/);
    assert.match(fn('goOnMeasuring'), /Math\.min\(slice, 250 - now\.spent\)[\s\S]*now\.ticked < 1800/);
    assert.match(fn('play'), /playSeed = newSeed\(\);\s*const params = startHandle\(\);/);
    // Once loaded, the length shows and the scrubber spans it before anything plays.
    assert.match(playback, /if \(effekseerContext\) measureLength\(true\);/);
    assert.match(fn('goOnMeasuring'), /lengthStale = false;\s*updateCounter\(\);\s*syncControls\(\);/);
    // A play or a scrub before it is known has the rest measured at once.
    for (const name of ['play', 'seekTo', 'startHandle']) assert.match(fn(name), /finishMeasuring\(\);/);
});

test('a seek pauses, replays only to go back, goes on past the primer length while the effect lives, and only a single step is heard', () => {
    const body = fn('seekTo');
    assert.match(body, /if \(replay \|\| !handle \|\| target < currentFrame\) \{/);
    assert.match(body, /const onward = !!\(handle && handle\.exists\) \|\| lengthOpen \|\| lengthStale;\s*const upper = Math\.max\(lastFrame\(\), currentFrame \+ \(onward \? 1 : 0\)\);/);
    assert.match(body, /const heard = !replay && target === currentFrame \+ 1;/);
    assert.match(body, /while \(currentFrame < target\) advanceEffekseerTick\(!heard \|\| currentFrame \+ 1 < target\);/);
    assert.match(body, /isPaused = true;[\s\S]*drawEffect\(\);/);
    // The render loop holds while paused, and Play resumes where it stands.
    assert.match(playback, /if \(!isPlaying \|\| isPaused \|\| !effekseerContext \|\| !gl\) \{/);
    assert.match(fn('play'), /if \(isPlaying && isPaused\) \{\s*isPaused = false;\s*lastTime = Date\.now\(\);\s*accumulator = 0;/);
    // A seek still queued for the next paint cannot undo Play or Stop.
    assert.match(fn('play'), /^const play = \(\) => \{[\s\S]{0,200}dropPendingSeek\(\);/);
    assert.match(fn('stop'), /^const stop = \(\) => \{\s*dropPendingSeek\(\);/);
    // A redraw after an edit keeps a queued scrub's frame.
    assert.match(fn('requestSeek'), /target: target \?\? seekRequest\?\.target \?\? null/);
    assert.match(source, /if \(isPaused\) requestSeek\(null, true\);/);
});

test('"+ Add" starts at the frame shown, and an HDR switch while paused comes back to it', () => {
    assert.match(source, /const previewFrame = this\._previewTimingFrame\?\.\(\);[\s\S]{0,200}timing-frame'\)\.value = Number\.isFinite\(previewFrame\) \? Math\.max\(frameBase, previewFrame\) : frameBase;/);
    assert.match(playback, /this\._previewTimingFrame = \(\) => \(isPlaying \? currentFrame : null\);/);
    assert.match(playback, /editorSelf\._previewTimingFrame = null;\s*editorSelf\._refreshPreviewTimings = null;/);
    assert.match(fn('reloadEffect'), /seekAfterLoad = isPaused \? \{ frame: currentFrame, seed: playSeed \} : null;/);
    assert.match(playback, /setTimeout\(\(\) => \{ if \(effekseerContext\) \{ playSeed = seed; seekTo\(frame\); \} \}, 0\);/);
});
