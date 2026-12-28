"use strict";
// The title screen loads three.js early only for a game that has 3D maps.
const test = require("node:test");
const assert = require("node:assert/strict");
const Reactor3D = require("../../runtime/reactor_3d.js");
const Prewarm = Reactor3D.ShaderPrewarm;

async function begun(map, leave) {
    let loads = 0;
    const kept = { document: global.document, $dataSystem: global.$dataSystem, Utils: global.Utils };
    const own = { ensureLoaded: Reactor3D.ensureLoaded, loadClassification: Reactor3D.loadClassification, isSupported: Reactor3D.isSupported };
    const readMap = Prewarm.readMap;
    Object.assign(global, { document: {}, $dataSystem: { startMapId: 7 }, Utils: { isNwjs: () => false } });
    Object.assign(Reactor3D, { ensureLoaded: async () => { loads++; return true; }, loadClassification: async () => {}, isSupported: () => true });
    Object.assign(Prewarm, { _active: false, _done: false, _expects: null });
    Prewarm.readMap = async url => { assert.equal(url, "data/Map007.json"); return map; };
    try {
        const first = Prewarm.begin();
        Prewarm.begin();
        if (leave) Prewarm.cancel();
        await first;
        assert.equal(Prewarm._active, false);
    } finally {
        Object.assign(global, kept);
        Object.assign(Reactor3D, own);
        Prewarm.readMap = readMap;
        Object.assign(Prewarm, { _active: false, _done: false, _expects: null });
    }
    return loads;
}

test("a 2D starting map leaves three.js undownloaded", async () => {
    assert.equal(await begun({ note: "", events: [null, { note: "<3d>" }] }), 0);
    assert.equal(await begun(null), 0);
});

test("a 3D starting map loads it once, at the title", async () => {
    assert.equal(await begun({ note: "<3d>" }), 1);
});

test("leaving the title before the answer leaves the loading to the map", async () => {
    assert.equal(await begun({ note: "<3d>" }, true), 0);
});
