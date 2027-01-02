'use strict';
// The one stand-in for a three.js renderer. It keeps what a renderer keeps (its target, its draw function, its size)
// and notes each draw in `drawn`. A renderer method it does not know answers with nothing instead of failing, so an
// engine change that asks the renderer one thing more does not break the tests that never cared about it.
function fakeRenderer(THREE, { width = 1280, height = 720, target = null, onRender = null, ...own } = {}) {
    let draw = null;
    const state = {
        isWebGPURenderer: true, coordinateSystem: THREE.WebGPUCoordinateSystem, autoClear: true, info: { render: {} }, drawn: [], onRender,
        getDrawingBufferSize: out => out.set(width, height), getSize: out => out.set(width, height), getPixelRatio: () => 1,
        getRenderTarget: () => target, setRenderTarget(next) { target = next || null; },
        getRenderObjectFunction: () => draw, setRenderObjectFunction(next) { draw = next; },
        render(scene, camera) { this.drawn.push({ target, scene, camera }); if (this.onRender) this.onRender(scene, camera); },
        ...own
    };
    return new Proxy(state, {
        get(held, name) {
            if (name in held || typeof name !== 'string') return held[name];
            return /^(get|set|has|init|clear|reset|copy|update|compile)[A-Z]/.test(name) ? () => undefined : undefined;
        }
    });
}

module.exports = { fakeRenderer };
