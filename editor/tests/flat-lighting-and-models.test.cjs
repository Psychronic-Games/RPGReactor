'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..', '..');

function loadFlatLightRuntime() {
    const spritesSrc = fs.readFileSync(path.join(root, 'runtime/reactor_sprites.js'), 'utf8');
    const start = spritesSrc.indexOf('function reactorFlatLightTexture(');
    const end = spritesSrc.indexOf('Spriteset_Map.prototype.suppressReactor3DGroundParallaxes');
    assert.ok(start >= 0 && end > start, 'flat lighting block found in reactor_sprites.js');
    const slice = spritesSrc.slice(start, end);

    const rendered = [];
    const destroyed = [];
    class FakePoint {
        constructor(x = 0, y = 0) { this.x = x; this.y = y; }
        set(x, y = x) { this.x = x; this.y = y; }
    }
    class FakeContainer {
        constructor() { this.children = []; this.scale = new FakePoint(1, 1); this.position = new FakePoint(0, 0); this.visible = true; }
        addChild(c) { c.parent = this; this.children.push(c); return c; }
        removeChild(c) { const i = this.children.indexOf(c); if (i >= 0) this.children.splice(i, 1); c.parent = null; return c; }
        setChildIndex(c, idx) { const i = this.children.indexOf(c); if (i >= 0) { this.children.splice(i, 1); this.children.splice(idx, 0, c); } }
        destroy() { this.destroyed = true; destroyed.push(this); }
    }
    class FakeSprite extends FakeContainer {
        constructor(texture = null) {
            super();
            this.texture = texture;
            this.anchor = new FakePoint(0, 0);
            this.width = 0;
            this.height = 0;
            this.rotation = 0;
            this.tint = 0xffffff;
            this.alpha = 1;
            this.blendMode = 'normal';
        }
    }
    const WHITE = { id: 'WHITE' };
    const FakePIXI = {
        BLEND_MODES: { MULTIPLY: 'multiply', ADD: 'add' },
        Container: FakeContainer,
        Sprite: FakeSprite,
        Texture: { WHITE, from: canvas => ({ canvas }) },
        RenderTexture: {
            create(opts) {
                return { ...opts, isRT: true, destroy(flag) { this.destroyed = flag; destroyed.push(this); } };
            }
        }
    };
    class Spriteset_Map extends FakeContainer {}
    const ctx = vm.createContext({
        PIXI: FakePIXI,
        Spriteset_Map,
        Graphics: {
            width: 816,
            height: 624,
            _app: {
                renderer: {
                    gl: { isContextLost: () => false },
                    render(opts) { rendered.push(opts); }
                }
            }
        },
        $gameMap: { tileWidth: () => 48, tileHeight: () => 48, adjustX: x => x, adjustY: y => y, reactorCameraZoom: () => 1 },
        $dataMap: { reactor3d: { lighting: { ambient: 0, ambientColour: '#ffffff' } } },
        ReactorFeatures: { on: () => true },
        Reactor3D: {
            LIGHT_BEAM: 'beam',
            LIGHT_SPOT: 'spot',
            DEFAULT_BEAM_WIDTH: 1,
            contextGeneration: 1,
            lightingEnabled: () => true,
            lightModeFor: () => 'flat',
            ambientFor: m => ({ intensity: m.reactor3d.lighting.ambient, colour: 0xffffff }),
            flatAmbientTint: a => a.intensity <= 0 ? 0x000000 : 0xffffff,
            flatLightOpacity: () => 0.4,
            roundLightCanvas: () => ({ kind: 'round' }),
            flatConeLightCanvas: () => ({ kind: 'cone' }),
            beamLightCanvas: () => ({ kind: 'beam' }),
            nativeLights: () => [{ type: 'point', x: 5, y: 5, height: 0, radius: 4, colour: 0xffbb66, intensity: 1.2 }],
            modelEffectLights: () => []
        }
    });
    vm.runInContext(slice, ctx);
    return { ctx, rendered, destroyed, WHITE };
}

test('2D flat lighting renders lights into the multiply lightmap at darkness 0 and cleans up', () => {
    const { ctx, rendered, destroyed, WHITE } = loadFlatLightRuntime();
    const ss = new ctx.Spriteset_Map();
    ss.updateReactorLighting2D();

    const state = ss._reactorFlatLights;
    assert.ok(state, 'flat light state created');
    assert.equal(rendered.length, 1, 'lightmap rendered once');
    assert.ok(state.lightMapTexture && state.lightMapTexture.isRT, 'lightmap RenderTexture allocated');
    assert.equal(state.darkness.texture, state.lightMapTexture, 'darkness multiply sprite samples lightmap');
    assert.equal(state.darkness.tint, 0xffffff, 'lightmap sprite tint stays white');
    assert.equal(state.lightMapAmbient.tint, 0x000000, 'ambient base inside lightmap is black at darkness 0');
    assert.equal(state.lightMapSprites.length, 1, 'point light added to lightmap');
    assert.equal(state.lightMapSprites[0].blendMode, 'add');
    assert.equal(state.lightMapSprites[0].alpha, 1, 'lightmap illuminates floor to full intensity');

    // Full daylight skips the lightmap RT and uses plain WHITE
    ctx.$dataMap.reactor3d.lighting.ambient = 1;
    ss.updateReactorLighting2D();
    assert.equal(rendered.length, 1, 'daylight does not render lightmap RT');
    assert.equal(state.darkness.texture, WHITE, 'daylight reverts darkness texture to WHITE');

    const rt = state.lightMapTexture;
    ss.destroyReactorLighting2D();
    assert.equal(ss._reactorFlatLights, null);
    assert.ok(destroyed.includes(rt), 'lightmap RT destroyed on teardown');
});

test('2D flat model shared paint keeps state.dirty while ShaderWarmup hides warming meshes', () => {
    const threeSrc = fs.readFileSync(path.join(root, 'runtime/reactor_3d.js'), 'utf8');
    const start = threeSrc.indexOf('Reactor3D._paintBattlerShared = function');
    const end = threeSrc.indexOf('Reactor3D.releaseBattlerState = function', start);
    assert.ok(start >= 0 && end > start, '_paintBattlerShared located');

    const ctx = vm.createContext({
        PIXI: { groupD8: { MIRROR_VERTICAL: 12 } },
        Reactor3D: {
            contextGeneration: 1,
            ShaderWarmup: { lastCallHidden: 0 },
            clearUnpackState() {},
            adoptGlTexture() {}
        }
    });
    vm.runInContext(threeSrc.slice(start, end), ctx);

    let warmupHidden = 2;
    const viewport = {
        scale: () => 1,
        renderer: () => ({ resetState() {} }),
        pixi: () => ({ gl: {} }),
        createTarget: () => ({ dispose() {} }),
        targetHandle: () => ({ id: 1 }),
        renderInto() { ctx.Reactor3D.ShaderWarmup.lastCallHidden = warmupHidden; }
    };
    const source = { id: 'src' };
    const sprite = { texture: { source, rotate: 0, updateUvs() {} } };
    const state = { flat: true, size: 128, dirty: false, bitmap: { baseTexture: { source } }, scene: {}, camera: {} };

    ctx.Reactor3D._paintBattlerShared(viewport, state, sprite);
    assert.equal(state.dirty, true, 'warming mesh hidden during one-shot paint marks sprite dirty for retry');

    state.dirty = false;
    warmupHidden = 0;
    ctx.Reactor3D._paintBattlerShared(viewport, state, sprite);
    assert.equal(state.dirty, false, 'settled draw leaves sprite clean');
});
