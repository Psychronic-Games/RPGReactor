# steamworks.js for NW.js on Windows

`steamworksjs.win32-x64-msvc.node` replaces the file of that name from the npm package `steamworks.js` 0.4.0 in every Windows package: the editor's (`dist-editor-worker.js`) and a game's that uses Steam (`build-worker.js`).

Why: the npm build looks up Node-API in the executable only. NW.js keeps Node in `node.dll`, so on Windows the npm build stops the whole process the moment it is loaded ("Node-API symbol has not been loaded"). The editor loads it only when Steam starts it, so the editor did not open from Steam (Steam build review, 2026-12-08) but did from its own folder. This build falls back to `node.dll`; Electron and Node, whose executables carry Node-API, are unchanged.

Built on the Linux desktop on 2026-12-08:

1. steamworks.js at commit `fa6c6af` (the commit published as 0.4.0), `https://github.com/ceifa/steamworks.js`.
2. napi-sys 2.4.0 with `napi-sys-2.4.0-nw.patch`, through `[patch.crates-io] napi-sys = { path = "..." }` in its `Cargo.toml`.
3. `cargo xwin build --release --target x86_64-pc-windows-msvc`; `target/x86_64-pc-windows-msvc/release/steamworksjs.dll` renamed to this file.

Checked under Wine with the NW.js 0.120 SDK: `require('steamworks.js')` loads, and `init()` without a Steam client throws an error the editor catches.
