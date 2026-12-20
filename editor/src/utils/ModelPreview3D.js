/** Dedicated, disposable Reactor3D viewport for read-only model previews. */
class ModelPreview3D {
    constructor(canvas, options = {}) {
        this.canvas = canvas;
        this.ensureLibraries = options.ensureLibraries;
        this.readBytes = options.readBytes;
        this.onError = options.onError;
        this.scene = null;
        this.camera = null;
        this.renderer = null;
        this.template = null;
        this.object = null;
        this.raf = 0;
        this.generation = 0;
        this.disposed = false;
        this.view = { yaw: 0, pitch: 18, distance: 4 };
        this.viewGoal = { ...this.view };
        this.lastFrameAt = 0;
        this.lastRenderAt = 0;
        this.lastInputAt = 0;
        // Drawn on demand: a still model is drawn once and then left alone.
        // `dirty` asks for one more frame; the camera easing toward its goal,
        // a texture landing, a theme switch or a resize each set it.
        this.dirty = true;
        this.sizeDirty = true;
        this.textures = [];
        this.textureVersion = -1;
        this.theme = null;
        this.bindInput();
    }

    /** Ask for one more frame: the preview draws nothing while nothing changes. */
    invalidate() {
        this.dirty = true;
    }

    /**
     * Every texture a model draws with, gathered once so a frame can tell a
     * late texture from a still one by adding up version numbers instead of
     * walking the model. three.js bumps a texture's version when its image
     * arrives, which is what a GLB's decoded images do after the first draw.
     */
    static collectTextures(...roots) {
        const textures = new Set();
        for (const root of roots) {
            if (!root) continue;
            for (const texture of root.userData?.glbTextures || []) if (texture) textures.add(texture);
            root.traverse?.(node => {
                for (const material of [node.material].flat()) {
                    if (!material) continue;
                    for (const value of Object.values(material)) if (value?.isTexture) textures.add(value);
                }
            });
        }
        return Array.from(textures);
    }

    static textureVersionSum(textures) {
        let sum = 0;
        for (const texture of textures || []) sum += (texture && texture.version) || 0;
        return sum;
    }

    /** The editor theme the backdrop was last drawn for; a switch repaints a still preview. */
    static themeKey() {
        return (typeof document !== 'undefined' && document.documentElement?.getAttribute?.('data-theme')) || 'dark';
    }

    /**
     * Report size changes instead of measuring the canvas every frame. Returns
     * a disconnect function, or null where ResizeObserver is missing and the
     * caller has to measure for itself.
     */
    static watchSize(element, onResize) {
        if (!element || typeof ResizeObserver === 'undefined') return null;
        const observer = new ResizeObserver(() => onResize());
        observer.observe(element);
        return () => observer.disconnect();
    }

    /**
     * Draw a preview that is only drawn when its picture changes, and say
     * whether it has to be drawn again. The draw leaves out any mesh whose
     * shaders are still compiling or whose pictures are still uploading
     * (Reactor3D.ShaderWarmup) and expects the next frame to show it; a
     * still preview has no next frame unless it asks for one.
     */
    static render(renderer, scene, camera) {
        Reactor3D.renderScene(renderer, scene, camera);
        // lastHidden is the last draw's, whichever renderer made it: only a renderer the warmup holds things for reads it.
        const warmup = Reactor3D.ShaderWarmup;
        return !!(warmup && warmup.enabled !== false && (!warmup.supported || warmup.supported(renderer)) && warmup.lastHidden > 0);
    }

    /** Inspection viewports own their light field and studio reflections. */
    static isolateLighting(object, uniforms) {
        const count = Reactor3D.SHADER_LIGHTS;
        uniforms ||= {
            rrLightCount: { value: 0 }, rrAmbient: { value: new Float32Array([1, 1, 1]) },
            rrLightPos: { value: new Float32Array(count * 4) },
            rrLightColor: { value: new Float32Array(count * 4) },
            rrLightAim: { value: new Float32Array(count * 4) },
            rrLightShadow: { value: new Float32Array(count).fill(-1) },
            rrLightGridEnabled: { value: 0 }, rrVolumeOn: { value: 0 }, rrDynOn: { value: 0 },
            rrWaterFarEdge: { value: 0 },
            // Keeping only ambient made metal and hair inherit the map's key
            // and night-time reflection tint. Their details vanished in the
            // Database even though the model still contained them.
            rrKeyLight: { value: new Float32Array([0.45, 0.8, 0.6, 0]) },
            rrKeyColor: { value: new Float32Array([1, 0.95, 0.9]) },
            rrEnvMap: { value: Reactor3D.studioEnvMap?.() || null },
            rrEnvMaxLod: { value: 0 }, rrEnvFlip: { value: -1 },
            rrEnvProbe: { value: new Float32Array(4) }, rrEnvProbeReach: { value: -1 },
            rrSkyLight: { value: new Float32Array([1, 1, 1]) }
        };
        this._lightingBindings ||= new WeakMap();
        object.traverse(node => {
            for (const material of [node.material].flat().filter(Boolean)) {
                if (!material.__reactorLit) continue;
                const bound = this._lightingBindings.get(material);
                if (bound) { bound.uniforms = uniforms; continue; }
                const binding = { uniforms };
                this._lightingBindings.set(material, binding);
                const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
                material.onBeforeCompile = function(shader, renderer) {
                    // The scene's shared uniform block (Reactor3D.SceneUniformBlock) is the last step of the compile:
                    // it reads the open map's lights for every value a material does not already hold, so the
                    // inspection light goes in before it looks. Assigned after, the model wore the map's room light.
                    const block = Reactor3D.SceneUniformBlock, apply = block && block.apply;
                    if (apply) block.apply = function(owner, target, drawn) {
                        Object.assign(target.uniforms, binding.uniforms);
                        return apply.call(this, owner, target, drawn);
                    };
                    try { compile.call(this, shader, renderer); } finally { if (apply) block.apply = apply; }
                    Object.assign(shader.uniforms, binding.uniforms);
                };
                material.customProgramCacheKey = function() { return key.call(this) + '|inspection-light-field'; };
                material.needsUpdate = true;
            }
        });
        return uniforms;
    }

    static studioEnvironment(renderer, { balanced = false } = {}) {
        const room = new THREE.Scene();
        const box = (w, h, d, color, x, y, z, intensity) => {
            const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.BackSide }));
            m.position.set(x, y, z);
            room.add(m);
            return m;
        };
        box(14, 8, 14, balanced ? '#78828f' : '#2a2c32', 0, 3, 0, 1);
        const soft = (w, h, x, y, z, intensity, color) => {
            const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(intensity), side: THREE.DoubleSide }));
            m.position.set(x, y, z);
            m.lookAt(0, 1, 0);
            room.add(m);
            if (balanced && w >= 5 && x !== 0) {
                // Window divisions give the shaded chrome reflected structure,
                // rather than another featureless bright plane.
                for (const u of [-.25,0,.25]) {
                    const bar = new THREE.Mesh(new THREE.PlaneGeometry(.10,h), new THREE.MeshBasicMaterial({color:0x243241,side:THREE.DoubleSide}));
                    bar.position.set(w*u,0,.012); m.add(bar);
                }
                const cross = new THREE.Mesh(new THREE.PlaneGeometry(w,.10), new THREE.MeshBasicMaterial({color:0x243241,side:THREE.DoubleSide}));
                cross.position.z=.014; m.add(cross);
            }
        };
        soft(3, 2, 3, 4, 4, 9, '#fff2e4');
        soft(3.2, 0.9, 0.4, 4.6, 1.8, 7.5, '#fff7ee');
        soft(2, 3, -4, 2.5, 2, 3.5, '#dfe8ff');
        soft(4, 1, -1, 3, -5, 6, '#e8eeff');
        soft(8, 8, 0, -0.9, 0, balanced ? 1.0 : 0.6, balanced ? '#b4c2ce' : '#8a7a6a');
        if (balanced) {
            // Broad wall cards keep polished metal legible between the bright
            // softboxes, including its shadow side and the underside of bowls.
            soft(6, 5, 5, 1.8, -1, 2.0, '#e3edff');
            soft(5, 4, -4, 1.5, -4, 1.4, '#f0f3ff');
            // Faint architectural divisions on every wall give flat chrome
            // faces something to reflect even when they miss a softbox.
            for (const [x,z] of [[6.96,0],[-6.96,0],[0,6.96],[0,-6.96]]) {
                const wall = new THREE.Mesh(new THREE.PlaneGeometry(13.8,7.8),new THREE.MeshBasicMaterial({color:0x78828f,side:THREE.DoubleSide}));
                wall.position.set(x,3,z);wall.lookAt(0,3,0);room.add(wall);
                for (let j=-4;j<=4;j++) {
                    const bar=new THREE.Mesh(new THREE.PlaneGeometry(.07,7.8),new THREE.MeshBasicMaterial({color:0x4c5868,side:THREE.DoubleSide}));
                    bar.position.set(j*1.4,0,.015);wall.add(bar);
                }
                for (const y of [-2,0,2]) {
                    const bar=new THREE.Mesh(new THREE.PlaneGeometry(13.8,.06),new THREE.MeshBasicMaterial({color:0x4c5868,side:THREE.DoubleSide}));
                    bar.position.set(0,y,.017);wall.add(bar);
                }
            }
        }
        const pmrem = new THREE.PMREMGenerator(renderer);
        const target = pmrem.fromScene(room, 0.03);
        pmrem.dispose();
        room.traverse(o => { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
        return target;
    }

    /** Builder GLBs use their exported PBR materials under the Builder's studio. */
    static configureStudio(renderer, scene, enabled) {
        if (!renderer || !scene) return;
        let studio = renderer.__rrInspectionStudio;
        if (enabled && !studio) {
            const target = this.studioEnvironment(renderer), lights = new THREE.Group();
            lights.add(new THREE.HemisphereLight(0xfff4e8, 0x3a3430, 0.4));
            for (const [color, intensity, position] of [[0xfff0e0, 2, [1.6, 3.2, 2.4]],
                [0xdce8ff, 0.5, [-2.5, 1.4, 1.6]], [0xdfe6f2, 1.3, [-1.2, 2.4, -2.8]]]) {
                const light = new THREE.DirectionalLight(color, intensity);
                light.position.fromArray(position); light.target.position.set(0, 0.8, 0);
                lights.add(light, light.target);
            }
            studio = renderer.__rrInspectionStudio = { target, lights };
        }
        renderer.toneMapping = enabled ? THREE.ACESFilmicToneMapping : THREE.NoToneMapping;
        renderer.toneMappingExposure = enabled ? 1.05 : 1;
        scene.environment = enabled ? studio.target.texture : null;
        scene.environmentIntensity = enabled ? 0.8 : 1;
        if (studio) {
            if (enabled && studio.lights.parent !== scene) scene.add(studio.lights);
            studio.lights.visible = enabled;
        }
    }

    static disposeStudio(renderer) {
        const studio = renderer?.__rrInspectionStudio;
        if (!studio) return;
        studio.lights.parent?.remove(studio.lights);
        studio.lights.traverse(light => light.dispose?.());
        studio.target.dispose();
        delete renderer.__rrInspectionStudio;
    }

    /** Neutral backdrop follows the editor theme without changing the model's colors. */
    static backgroundColor() {
        const theme = document.documentElement.getAttribute('data-theme') || 'dark';
        if (!this._background || this._backgroundTheme !== theme) {
            const css = getComputedStyle(document.documentElement).getPropertyValue('--color-model-preview-bg').trim();
            this._background = new THREE.Color(css || '#1a1a1e');
            this._backgroundTheme = theme;
        }
        return this._background;
    }

    static updateBackground(scene) {
        if (!scene) return;
        if (!scene.background) scene.background = new THREE.Color();
        scene.background.copy(this.backgroundColor());
    }

    bindInput() {
        let dragging = false;
        let lastX = 0;
        let lastY = 0;
        this.pointerDown = event => {
            if (event.button !== 0 && event.button !== 2) return;
            dragging = true;
            lastX = event.clientX;
            lastY = event.clientY;
            this.canvas.style.cursor = 'grabbing';
            this.canvas.setPointerCapture?.(event.pointerId);
            event.preventDefault();
        };
        this.pointerMove = event => {
            if (!dragging) return;
            const dx = event.clientX - lastX;
            const dy = event.clientY - lastY;
            lastX = event.clientX;
            lastY = event.clientY;
            this.viewGoal.yaw -= dx * 0.4;
            this.viewGoal.pitch = Math.min(72, Math.max(5, this.viewGoal.pitch - dy * 0.3));
            this.lastInputAt = performance.now();
            this.dirty = true;
        };
        this.pointerUp = event => {
            dragging = false;
            this.canvas.style.cursor = 'grab';
            this.canvas.releasePointerCapture?.(event.pointerId);
        };
        this.wheel = event => {
            event.preventDefault();
            const factor = event.deltaY > 0 ? 1.15 : 1 / 1.15;
            this.viewGoal.distance = Math.min(20, Math.max(1.2, this.viewGoal.distance * factor));
            this.lastInputAt = performance.now();
            this.dirty = true;
        };
        this.contextMenu = event => event.preventDefault();
        this.canvas.addEventListener('pointerdown', this.pointerDown);
        window.addEventListener('pointermove', this.pointerMove);
        window.addEventListener('pointerup', this.pointerUp);
        this.canvas.addEventListener('wheel', this.wheel, { passive: false });
        this.canvas.addEventListener('contextmenu', this.contextMenu);
    }

    async load({ filePath, extension, baseUrl, texture = '' }) {
        const generation = ++this.generation;
        try {
            const ready = await this.ensureLibraries?.();
            if (!ready) throw new Error('The 3D preview libraries could not be loaded.');
            if (this.disposed || generation !== this.generation) return false;
            const bytes = await this.readBytes?.(filePath);
            if (!bytes) throw new Error('The model file could not be read.');
            if (this.disposed || generation !== this.generation) return false;
            const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
            let template;
            if (String(extension).toLowerCase() === '.glb') {
                const parsed = Reactor3D.readGlb(buffer);
                const unsafeImages = (parsed.json.images || []).filter(image =>
                    (image.uri && !/^data:image\/(?:png|jpeg|webp);base64,/i.test(image.uri))
                    || (!image.uri && image.mimeType && !/^image\/(?:png|jpeg|webp)$/i.test(image.mimeType)));
                if (unsafeImages.length) {
                    // Resource previews never let model metadata fetch local or remote sidecars.
                    for (const image of unsafeImages) image.uri = 'data:,';
                    template = Reactor3D.buildGlbTemplate(parsed.json, parsed.bin, '');
                }
            }
            if (!template) {
                const beforeBuild = () => {
                    if (this.disposed || generation !== this.generation) {
                        throw new Error('The model preview was superseded.');
                    }
                };
                template = Reactor3D.readModelAsync
                    ? await Reactor3D.readModelAsync(buffer, extension, baseUrl, texture, { beforeBuild })
                    : Reactor3D.readModel(buffer, extension, baseUrl, texture);
            }
            if (this.disposed || generation !== this.generation) {
                ModelPreview3D.disposeObject(template);
                return false;
            }
            this.replaceTemplate(template);
            return true;
        } catch (error) {
            if (!this.disposed && generation === this.generation) this.onError?.(error);
            return false;
        }
    }

    replaceTemplate(template) {
        this.disposeModels();
        this.template = template;
        if (!this.renderer) this.createRenderer();
        const model = Reactor3D.cloneModelTemplate
            ? Reactor3D.cloneModelTemplate(template)
            : template.clone(true);
        const extent = template.userData?.glbSize || { x: 1, y: 1, z: 1 };
        const scale = 1.6 / Math.max(extent.x, extent.y, extent.z, 0.0001);
        model.scale.setScalar(scale);
        model.position.set(0, -(extent.y * scale) / 2, 0);
        this.object = new THREE.Group();
        this.object.add(model);
        ModelPreview3D.isolateLighting(this.object);
        this.scene.add(this.object);
        this.object.updateMatrixWorld?.(true);
        this.object.traverse?.(node => { node.updateMatrix?.(); node.matrixAutoUpdate = false; });
        Reactor3D.StillGroup?.holdStatic?.(this.object);
        this.textures = ModelPreview3D.collectTextures(template, this.object);
        this.textureVersion = -1;
        this.lastInputAt = performance.now();
        this.dirty = true;
    }

    createRenderer() {
        this.scene = new THREE.Scene();
        ModelPreview3D.updateBackground(this.scene);
        this.camera = Reactor3D.createCamera({ fov: 40 });
        this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true });
        this.renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
        if (THREE.SRGBColorSpace) this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        // The canvas is measured when it changes size, not on every frame:
        // reading its rectangle forces a layout, and the loop runs at the
        // display's refresh rate whether or not anything moved.
        this.unwatchSize = ModelPreview3D.watchSize(this.canvas, () => { this.sizeDirty = true; });
        this._wakeOnPlaytest = () => {
            if (this.disposed || !this.renderer || this.raf) return;
            const hidden = typeof document !== 'undefined' && document.hidden;
            const playtest = typeof window !== 'undefined' && !!window.reactor?.playtestManager?.ownsGpu?.();
            if (!hidden && !playtest) {
                this.lastFrameAt = 0;
                this.raf = requestAnimationFrame(this.tick);
            }
        };
        if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
            window.addEventListener('rr-playtest-state', this._wakeOnPlaytest);
        }
        if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
            document.addEventListener('visibilitychange', this._wakeOnPlaytest);
        }
        this.tick = now => {
            if (this.disposed || !this.renderer) { this.raf = 0; return; }
            if ((typeof document !== 'undefined' && document.hidden)
                || (typeof window !== 'undefined' && window.reactor?.playtestManager?.ownsGpu?.())) {
                this.raf = 0;
                return;
            }
            if (this.sizeDirty || !this.unwatchSize) {
                this.sizeDirty = false;
                const rect = this.canvas.getBoundingClientRect();
                const width = Math.max(1, Math.round(rect.width));
                const height = Math.max(1, Math.round(rect.height));
                const pixelRatio = this.renderer.getPixelRatio();
                const bufferWidth = Math.floor(width * pixelRatio);
                const bufferHeight = Math.floor(height * pixelRatio);
                if (this.canvas.width !== bufferWidth || this.canvas.height !== bufferHeight) {
                    this.renderer.setSize(width, height, false);
                    this.camera.aspect = width / height;
                    this.camera.updateProjectionMatrix();
                    this.dirty = true;
                }
            }
            const theme = ModelPreview3D.themeKey();
            if (theme !== this.theme) {
                this.theme = theme;
                this.dirty = true;
            }
            const textureVersion = ModelPreview3D.textureVersionSum(this.textures);
            if (textureVersion !== this.textureVersion) {
                this.textureVersion = textureVersion;
                this.dirty = true;
            }
            const dt = Math.min(0.1, (now - (this.lastFrameAt || now)) / 1000);
            this.lastFrameAt = now;
            const ease = 1 - Math.exp(-dt / 0.07);
            this.view.yaw += (this.viewGoal.yaw - this.view.yaw) * ease;
            this.view.pitch += (this.viewGoal.pitch - this.view.pitch) * ease;
            this.view.distance += (this.viewGoal.distance - this.view.distance) * ease;
            const moving = Math.abs(this.viewGoal.yaw - this.view.yaw) > 0.01
                || Math.abs(this.viewGoal.pitch - this.view.pitch) > 0.01
                || Math.abs(this.viewGoal.distance - this.view.distance) > 0.001;
            // A still model is not drawn again: the old 10 Hz idle repaint
            // kept an integrated GPU busy for a picture that never changed.
            if (moving || this.dirty) {
                this.dirty = false;
                Reactor3D.aimCamera(this.camera, { x: -0.5, y: 0, z: -0.5 }, this.view);
                ModelPreview3D.updateBackground(this.scene);
                if (ModelPreview3D.render(this.renderer, this.scene, this.camera)) this.dirty = true;
                this.lastRenderAt = now;
            }
            this.raf = requestAnimationFrame(this.tick);
        };
        this.raf = requestAnimationFrame(this.tick);
    }

    disposeModels() {
        if (this.object?.parent) this.object.parent.remove(this.object);
        ModelPreview3D.disposeObject(this.object, this.template);
        this.object = null;
        this.template = null;
    }

    static disposeObject(...roots) {
        const geometries = new Set();
        const materials = new Set();
        const textures = new Set();
        for (const root of roots) {
            if (!root?.traverse) continue;
            for (const texture of root.userData?.glbTextures || []) textures.add(texture);
            root.traverse(node => {
                if (node.geometry) geometries.add(node.geometry);
                const list = Array.isArray(node.material) ? node.material : [node.material];
                for (const material of list) {
                    if (!material) continue;
                    materials.add(material);
                    for (const value of Object.values(material)) {
                        if (value?.isTexture && value !== Reactor3D._studioEnv) textures.add(value);
                    }
                }
            });
        }
        for (const geometry of geometries) geometry.dispose?.();
        for (const material of materials) material.dispose?.();
        for (const texture of textures) {
            texture.dispose?.();
            if (texture.userData?.reactorObjectUrl) URL.revokeObjectURL?.(texture.userData.reactorObjectUrl);
            texture.image?.close?.();
            texture.source?.data?.close?.();
        }
    }

    dispose() {
        if (this.disposed) return;
        this.disposed = true;
        this.generation++;
        if (this.raf) cancelAnimationFrame(this.raf);
        this.raf = 0;
        this.unwatchSize?.();
        this.unwatchSize = null;
        if (this._wakeOnPlaytest) {
            if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
                window.removeEventListener('rr-playtest-state', this._wakeOnPlaytest);
            }
            if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
                document.removeEventListener('visibilitychange', this._wakeOnPlaytest);
            }
            this._wakeOnPlaytest = null;
        }
        this.textures = [];
        this.canvas.removeEventListener('pointerdown', this.pointerDown);
        window.removeEventListener('pointermove', this.pointerMove);
        window.removeEventListener('pointerup', this.pointerUp);
        this.canvas.removeEventListener('wheel', this.wheel);
        this.canvas.removeEventListener('contextmenu', this.contextMenu);
        this.disposeModels();
        if (this.renderer) {
            this.renderer.dispose();
            const gl = this.renderer.getContext?.();
            gl?.getExtension?.('WEBGL_lose_context')?.loseContext?.();
        }
        this.renderer = null;
        this.scene = null;
        this.camera = null;
        this.canvas = null;
    }
}

if (typeof window !== 'undefined') window.ModelPreview3D = ModelPreview3D;
if (typeof module !== 'undefined' && module.exports) module.exports = ModelPreview3D;
