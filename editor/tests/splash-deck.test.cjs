'use strict';
// The splash pictures (2026-12-11): every picture in images/splash/, shown as a shuffled deck across launches.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const editor = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(editor, 'index.html'), 'utf8');
const script = html.slice(html.indexOf('<img id="splash-image"'), html.indexOf('</script>', html.indexOf('<img id="splash-image"')));
const body = script.slice(script.indexOf('(() => {'));

/** One launch of the editor's splash, with no NW.js (the packaged list), on a `storage` kept between launches. */
function launch(list, storage) {
    const image = { dataset: { splashImages: list.join(',') }, style: {}, src: '' };
    const localStorage = { getItem: k => (k in storage ? storage[k] : null), setItem: (k, v) => { storage[k] = String(v); } };
    const document = { getElementById: () => image };
    new Function('document', 'localStorage', 'window', body)(document, localStorage, { location: { protocol: 'chrome-extension:' } });
    return image.src.replace(/^images\//, '');
}

test('every picture is shown once before any comes again, and a new deck does not start on the last one', () => {
    const list = Array.from({ length: 25 }, (_, i) => `splash/p${i}.png`), storage = {};
    for (let round = 0; round < 6; round++) {
        const seen = [];
        for (let i = 0; i < list.length; i++) seen.push(launch(list, storage));
        assert.deepEqual([...seen].sort(), [...list].sort(), `round ${round}: each once`);
        const next = launch(list, storage);
        assert.notEqual(next, seen[seen.length - 1], 'no picture twice in a row across decks');
        // The next round's first was taken to look: back on top of its deck, for the next round to count.
        const kept = JSON.parse(storage.rrSplashDeck);
        storage.rrSplashDeck = JSON.stringify({ deck: [next, ...kept.deck], known: kept.known });
        storage.rrSplashDeckLast = seen[seen.length - 1];
    }
});

test('a picture added joins the deck under way; one removed leaves it', () => {
    const storage = {}, list = ['splash/a.png', 'splash/b.png', 'splash/c.png'];
    const first = launch(list, storage);
    // One not shown yet is removed, and one is added: the deck holds the other unshown one and the new one.
    const [removed, stays] = list.filter(name => name !== first);
    const grown = [first, stays, 'splash/new.webp'];
    const rest = [launch(grown, storage), launch(grown, storage)];
    assert.ok(!rest.includes(removed), 'a removed picture is not shown');
    assert.ok(!rest.includes(first), 'nor one already shown in this deck');
    assert.ok(rest.includes('splash/new.webp'), 'the new picture comes in this deck');
});

test('the desktop reads images/splash/ (PNG, JPG, WebP); the web build bakes the same folder; old pictures are kept out of the app', () => {
    assert.match(script, /path\.join\(folder, 'splash'\)/);
    assert.match(script, /const PICTURE = \/\\\.\(png\|jpe\?g\|webp\)\$\/i/);
    assert.match(fs.readFileSync(path.join(editor, 'build-scripts', 'dist-editor-worker.js'), 'utf8'), /path\.join\(webRoot, 'images', 'splash'\)/);
    const pictures = fs.readdirSync(path.join(editor, 'images', 'splash')).filter(n => /\.(png|jpe?g|webp)$/i.test(n));
    assert.ok(pictures.length >= 6);
    assert.ok(!fs.readdirSync(path.join(editor, 'images')).some(n => /^splash-screen-/.test(n)), 'no splash picture left beside the icons');
    assert.ok(fs.existsSync(path.join(editor, '..', 'docs', 'media', 'splash-kept')), 'pictures set aside live outside the editor');
});
