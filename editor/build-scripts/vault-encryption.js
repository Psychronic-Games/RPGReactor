'use strict';
/**
 * Encrypts a staged game's data, 3D models and effects, whole and under their own names, and puts the script that
 * reads them (game-vault.js) first in its page. Images and audio have MZ's own format (asset-encryption.js).
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const installReactorVault = require('./game-vault');

const MAGIC = Buffer.from('RRVAULT1', 'latin1');
const FOLDERS = ['data', '3d', 'effects'];
const SCRIPT = 'js/reactor_vault.js';
// Played by the browser straight from the file, in pieces: they stay as they are.
const LEFT_PLAIN = new Set(['.mp4', '.webm', '.mkv', '.ogv', '.ogg', '.m4a', '.mp3', '.wav', '.flac', '.opus']);

const sha256 = value => crypto.createHash('sha256').update(value).digest();
const isSealed = bytes => bytes.length >= MAGIC.length + 12 && bytes.subarray(0, MAGIC.length).equals(MAGIC);

/** The same file under the same key is the same encrypted file, so a store's update holds only what changed. */
function seal(bytes, key, name) {
    const nonce = crypto.createHmac('sha256', key).update(name).update('\0').update(bytes).digest().subarray(0, 12);
    return Buffer.concat([MAGIC, nonce, crypto.createCipheriv('chacha20', key, Buffer.concat([Buffer.alloc(4), nonce])).update(bytes)]);
}

/** The reader with its key, the key in two halves so it is not lying there as text. */
function readerScript(key) {
    const mask = sha256(Buffer.concat([key, Buffer.from('mask')]));
    const words = buffer => Array.from({ length: 8 }, (_, i) => buffer.readUInt32LE(i * 4));
    const a = words(Buffer.from(key.map((value, i) => value ^ mask[i])));
    return `(${installReactorVault})({a:${JSON.stringify(a)},b:${JSON.stringify(words(mask))},roots:/^(${FOLDERS.join('|')})\\//i});\n`;
}

/** Encrypts the staged game in place. `keyText` is any text the key is made from. Returns how many files it encrypted. */
function encryptStagedFiles(stagingDir, keyText, onFile = null) {
    const page = path.join(stagingDir, 'index.html');
    if (!fs.existsSync(page)) throw new Error('Encryption needs index.html.');
    const key = sha256(`rpg-reactor-vault:${keyText}`);
    const files = [];
    const walk = relative => {
        const folder = path.join(stagingDir, relative);
        if (!fs.existsSync(folder)) return;
        for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
            const name = `${relative}/${entry.name}`;
            if (entry.isDirectory()) walk(name);
            else if (entry.isFile() && !LEFT_PLAIN.has(path.extname(entry.name).toLowerCase())) files.push(name);
        }
    };
    FOLDERS.forEach(walk);
    files.forEach((name, index) => {
        const file = path.join(stagingDir, name), bytes = fs.readFileSync(file);
        if (!isSealed(bytes)) fs.writeFileSync(file, seal(bytes, key, name));
        if (onFile) onFile(index + 1, files.length);
    });
    fs.mkdirSync(path.join(stagingDir, 'js'), { recursive: true });
    fs.writeFileSync(path.join(stagingDir, SCRIPT), readerScript(key));
    const html = fs.readFileSync(page, 'utf8'), tag = `<script src="${SCRIPT}"></script>`;
    if (!html.includes(tag)) {
        // Before any other script: in the head, or where the page has none, before its first script.
        const at = /<head[^>]*>/i.exec(html) || /(?=<script)/i.exec(html) || /<!doctype[^>]*>/i.exec(html);
        const cut = at ? at.index + at[0].length : 0;
        fs.writeFileSync(page, html.slice(0, cut) + tag + html.slice(cut));
    }
    return files.length;
}

module.exports = { FOLDERS, SCRIPT, seal, isSealed, readerScript, encryptStagedFiles };
