'use strict';
const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const repoRoot = path.resolve(__dirname, '..', '..');
const Reactor3D = require(path.join(repoRoot, 'runtime', 'reactor_3d.js'));

const MAX_COMBINED_TEXTURE_IMAGE_UNITS = 0x8B4D;
const SAMPLER_2D = 0x8B5E, SAMPLER_3D = 0x8B5F, SAMPLER_CUBE = 0x8B60, SAMPLER_2D_SHADOW = 0x8B62, UNSIGNED_INT_SAMPLER_3D = 0x8DD3;

/** A renderer whose context has `combined` units and whose three capabilities report `fragment`. */
function renderer(combined, fragment = 16) {
    const calls = [];
    const gl = {
        MAX_COMBINED_TEXTURE_IMAGE_UNITS, TEXTURE0: 0x84C0, TEXTURE_2D: 0x0DE1,
        getParameter: p => p === MAX_COMBINED_TEXTURE_IMAGE_UNITS ? combined : 0,
        activeTexture: unit => calls.push(unit - 0x84C0),
        bindTexture: () => {}
    };
    return { calls, capabilities: { maxTextures: fragment }, getContext: () => gl };
}

/**
 * A program's samplers in the order a skinned, lit body declares them (read from a linked program in the Demo's
 * battle on 0.99.8.2): the bones, then the lighting's own, then the material's map. setValue hands out a unit as
 * three's setValueT1 does: textures.allocateTextureUnit() at each bind, counted afresh per draw.
 */
function skinnedBody() {
    const used = {};
    const u = (id, type) => ({ id, type, setValue(gl, v, textures) { used[id] = textures.allocateTextureUnit(); } });
    const seq = [
        u('boneTexture', SAMPLER_2D),
        u('rrShadowAtlas', SAMPLER_2D_SHADOW), u('rrShadowDynAtlas', SAMPLER_2D_SHADOW),
        u('rrEnvMap', SAMPLER_CUBE),
        u('rrMirrorMap0', SAMPLER_2D), u('rrMirrorMap1', SAMPLER_2D), u('rrMirrorMap2', SAMPLER_2D), u('rrMirrorMap3', SAMPLER_2D),
        u('rrSurfaceMap', SAMPLER_2D), u('rrNormalMap', SAMPLER_2D),
        u('rrLightGrid', UNSIGNED_INT_SAMPLER_3D),
        u('rrVolumeStatic', SAMPLER_3D), u('rrVolumeFlicker', SAMPLER_3D), u('rrVolumePulse', SAMPLER_3D),
        u('rrDynAtlas', SAMPLER_2D), u('rrWaterFar', SAMPLER_2D),
        u('map', SAMPLER_2D)
    ];
    return { uniforms: { seq }, used };
}

/** One draw: units start at 0, as three's resetTextureUnits leaves them; the highest unit asked for comes back. */
function draw(body) {
    let next = 0, highest = -1;
    const textures = { allocateTextureUnit() { const unit = next++; highest = Math.max(highest, unit); return unit; } };
    for (const u of body.uniforms.seq) {
        const before = next;
        u.setValue(null, {}, textures);
        if (next === before) highest = Math.max(highest, body.used[u.id]);   // a pinned unit, not handed out by three
    }
    return { highest, handedOut: next };
}

test('a skinned body keeps the scene samplers pinned at the top of the combined units', () => {
    const body = skinnedBody();
    assert.equal(Reactor3D.PinnedSamplers.apply(body.uniforms, renderer(32)), true, 'nine of its own fit below 24');
    const { highest, handedOut } = draw(body);
    assert.equal(handedOut, 9, 'three numbers only the body\'s own: bones, environment, four mirrors, surface, normal, map');
    assert.ok(handedOut <= 16, 'so three never reaches the fragment limit it warns against');
    assert.deepEqual(Reactor3D.PinnedSamplers.NAMES.map(name => body.used[name]), [24, 25, 26, 27, 28, 29, 30, 31]);
    assert.equal(body.used.map, 8);
    assert.equal(highest, 31);
});

test('where only the fragment limit is known the body keeps three\'s units, as before', () => {
    const body = skinnedBody();
    const fragmentOnly = { capabilities: { maxTextures: 16 } };   // no context to ask
    assert.equal(Reactor3D.PinnedSamplers.apply(body.uniforms, fragmentOnly), false);
    assert.equal(draw(body).handedOut, 17, 'three numbers all seventeen, as 0.99.8.2 shipped');
});

test('the unit count is read from the context once per renderer and falls back to three\'s', () => {
    const r = renderer(32);
    let reads = 0;
    const gl = r.getContext(), get = gl.getParameter;
    gl.getParameter = p => { reads++; return get(p); };
    r.getContext = () => gl;
    assert.equal(Reactor3D.textureUnitCount(r), 32);
    assert.equal(Reactor3D.textureUnitCount(r), 32);
    assert.equal(reads, 1);
    assert.equal(Reactor3D.textureUnitCount({ capabilities: { maxTextures: 16 } }), 16);
    assert.equal(Reactor3D.textureUnitCount(renderer(0, 16)), 16, 'a context that reports nothing');
    assert.equal(Reactor3D.textureUnitCount(null), 0);
});

test('unbinding the atlases reaches every low unit and both pinned shadow atlas units', () => {
    const S = Reactor3D.Shadows, P = Reactor3D.PinnedSamplers, saved = { atlas: S._atlas, owner: S._renderer };
    const r = renderer(32);
    try {
        S._atlas = {};
        S._renderer = r;
        S.unbindFrom(r);
        const base = 32 - P.NAMES.length;
        assert.deepEqual(P.NAMES.slice(0, 2), ['rrShadowAtlas', 'rrShadowDynAtlas']);
        const expected = [...Array.from({ length: 16 }, (_, unit) => unit), base, base + 1];
        assert.deepEqual(r.calls.slice(0, -1), expected);
        assert.equal(r.calls[r.calls.length - 1], 0, 'unit 0 active again afterwards');
    } finally {
        S._atlas = saved.atlas;
        S._renderer = saved.owner;
    }
});
