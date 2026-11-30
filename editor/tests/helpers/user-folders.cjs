'use strict';
// The per-user folders the legacy-import code reads and writes, pointed into a test's own folder.
//
// `RtpManager.downloadFolder` keeps a downloaded or unpacked RTP under XDG_DATA_HOME on Linux, under HOME on macOS
// and under APPDATA on Windows. Tests that redirected only HOME and XDG_DATA_HOME unpacked their fixture RTPs into the
// real `%APPDATA%\RPG Reactor\RTP` on every Windows run, where the editor then took them for installed RTPs.
const path = require('node:path');

/**
 * Sets HOME, XDG_DATA_HOME (`<root>/<data>`) and APPDATA inside `root`, and clears the two RTP path variables, so
 * nothing is read from or written to the user's own folders. Returns the function that puts every one back.
 */
function userFoldersIn(root, data = 'data') {
    const set = {
        HOME: path.join(root, 'home'),
        XDG_DATA_HOME: path.join(root, data),
        APPDATA: path.join(root, 'appdata'),
        RPG2K_RTP_PATH: undefined,
        RPG2K3_RTP_PATH: undefined,
    };
    const saved = {};
    const put = (key, value) => { if (value === undefined) delete process.env[key]; else process.env[key] = value; };
    for (const [key, value] of Object.entries(set)) { saved[key] = process.env[key]; put(key, value); }
    return () => { for (const [key, value] of Object.entries(saved)) put(key, value); };
}

module.exports = { userFoldersIn };
