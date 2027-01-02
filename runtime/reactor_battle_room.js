/* A battle-owned map viewport. No exploration globals or live map events are replaced. */
(function(root) {
    'use strict';
    /** Each bitmap a billboard was drawn from: the texture watched and how often it has changed (BattleRoomView.pictureStamp). */
    const PICTURE_WATCH = new WeakMap();
    class BattleRoomView {
        constructor(map, tileset, settings, assets) {
            this.map = map; this.tileset = tileset; this.settings = settings; this.assets = assets;
            this.models = new Map(); this.billboards = new Map(); this.disposed = false; this.frame = 0; this.effectPlays = new Map();
        }
        /**
         * Between two pieces of work on a room begun while the map still plays (`ahead`, ReactorBattlePresentation.beginAhead):
         * the map has its frame. Once the battle waits for the room there is no pause.
         */
        breathe() {
            if (!this.ahead || this.hurry) return Promise.resolve();
            // One piece of work to a frame drawn. (A window not drawn has no frames: the timer.)
            return new Promise(done => { const timer = setTimeout(done, 50); root.requestAnimationFrame?.(() => { clearTimeout(timer); done(); }); });
        }
        /** A piece of a room begun ahead: what the map being played reads (its surfaces, whether anything in it shines) is left as it was. */
        lay(work) {
            const R = root.Reactor3D, M = R.Reflections, keys = BattleRoomView.MAP_GLOBALS, was = keys.map(key => R[key]), wanted = !!M?.wanted;
            if (this._globals) keys.forEach((key, i) => R[key] = this._globals[i]);
            if (M) M.wanted = false;
            try { return work(); } finally {
                this._globals = keys.map(key => R[key]); keys.forEach((key, i) => R[key] = was[i]);
                if (M) { this.shines = this.shines || M.wanted; M.wanted = wanted; }
            }
        }
        /** The fighters of a room begun ahead, made with no world round them yet (a battle on the map being played: its world is the map's until the battle has it). */
        shelf() {
            const R = root.Reactor3D, T = root.THREE;
            this.view = R.acquireViewport(); this.renderer = this.view.renderer(); this.uniforms = R.lightUniforms();
            this.scene = new T.Scene(); this.scene.userData.rrOwnLights = true; this.camera = R.createCamera({ fov: 40 });
        }
        async build() {
            const R = root.Reactor3D, T = root.THREE;
            // On the map being played: its own world, as it stands (Reactor3D.StandingMap, `standing`). Nothing of it is built.
            const standing = this.standing || null;
            const mapData = standing ? null : this.map.data;
            let hasTiles = false;
            if (mapData) { for (let i = 0; i < mapData.length; i++) if (mapData[i]) { hasTiles = true; break; } }
            const sheets = hasTiles ? await Promise.all(this.tileset.tilesetNames.map(name => name ? this.assets.image('tilesets', name) : null)) : this.tileset.tilesetNames.map(() => null);
            const parallaxes = new Map();
            const names = new Set([this.map.parallaxName, ...R.parallaxGroundLayers(this.map).map(p => p.name)]);
            const room = R.roomFor(this.map);
            if (room) for (const value of [room.floor, room.walls, room.ceiling, room.sky]) if (typeof value === 'string') names.add(value);
            const skySpec = R.skyFor ? R.skyFor(this.map) : null;
            if (skySpec && typeof skySpec.name === 'string') names.add(skySpec.name);
            if (!standing) await Promise.all([...names].filter(Boolean).map(async name => parallaxes.set(name, await this.assets.image('parallaxes', name))));
            // The material images of the map's ground and pieces: the game reads them itself; the editor, which has no
            // image manager, hands them over (without them a painted road and a built wall stood bare).
            const materials = !standing && typeof this.assets.materials === 'function' ? await this.assets.materials(this.map) : null;
            if (this.disposed) return false;
            // Pre-decode all Battle Room wall/floor/parallax/material images off-thread on WebGPU so Frame 1
            // uploads 2400x2400 surfaces in ~1-2 ms instead of 80-100 ms each!
            if (R.isWebGPU && R.isWebGPU() && R.WebGPU && R.WebGPU.predecodeImage) {
                const predec = bm => { const im = bm && (bm.image || bm._image || bm); if (im && im.tagName === 'IMG') R.WebGPU.predecodeImage(im, false); };
                for (const bm of parallaxes.values()) predec(bm);
                for (const bm of sheets) predec(bm);
                if (materials) for (const bm of Object.values(materials)) predec(bm);
            }
            // Geometry's published map caches are legacy lookup accelerators.
            // Preserve them while building our own scene, whose data stays local.
            const keys = BattleRoomView.MAP_GLOBALS;
            const saved = keys.map(key => R[key]);
            // A new MapScene switches reflections off until something in it shines; a view that
            // keeps drawing behind the room (the editor's map) has its switch back on dispose.
            this.hostReflections = !!R.Reflections?.wanted;
            // Compute battle arena center to avoid building unseen distant surround rings and 100+ far-away props
            // synchronously on huge in-place outdoor maps (e.g. 120x120 Forest Road).
            let arenaX = (this.map.width || 20) * 0.5, arenaZ = (this.map.height || 20) * 0.5;
            const pts = [];
            for (const arr of [this.settings.actors, this.settings.enemies]) {
                if (Array.isArray(arr)) for (const p of arr) if (p && Number.isFinite(p.x) && Number.isFinite(p.y)) pts.push(p);
            }
            if (pts.length) {
                let sx = 0, sz = 0;
                for (let i = 0; i < pts.length; i++) { sx += pts[i].x; sz += pts[i].y; }
                arenaX = sx / pts.length; arenaZ = sz / pts.length;
            } else if (this.settings.camera && Number.isFinite(this.settings.camera.x) && Number.isFinite(this.settings.camera.z)) {
                arenaX = this.settings.camera.x; arenaZ = this.settings.camera.z;
            }
            const loadMaterial = materials ? name => materials[name] || null : name => R.defaultMaterialLoader(name);
            const make = staged => new R.MapScene(this.map, sheets, { flags: this.tileset.flags, tilesetId: this.tileset.id,
                    tileSize: this.assets.tileSize || 48, loadParallax: name => parallaxes.get(name), ...staged,
                    ...(materials ? { loadMaterial, loadMaterialSettings: name => this.assets.materialSettings?.(name) || null } : {}) });
            if (standing) this.world = standing.scene;
            else if (this.ahead) {
                // While the map still plays: a few milliseconds a frame, in the order the map's own arrival lays it (Reactor3D.Arrival).
                do { await this.breathe(); if (this.disposed) return false; } while (!R.stepPieceIndex(this.map, this.hurry ? 12 : 5));
                await this.breathe(); if (this.disposed) return false;
                const world = this.world = this.lay(() => make({ staged: true, ahead: true })), budget = () => this.hurry ? 12 : 5;
                const steps = [() => world.layQueuedPieces(budget()), () => { world._followUps = []; world.addWater(this.map, loadMaterial); return true; }, () => world.runFollowUp()];
                await this.breathe(); if (this.disposed) return false;
                world.addPieces(this.map, loadMaterial, true);
                for (const step of steps) for (let done = false; !done;) {
                    await this.breathe(); if (this.disposed) return false;
                    done = this.lay(step);
                }
                world._followUps = null;
            }
            else try {
                this.world = make();
            } finally { keys.forEach((key, i) => R[key] = saved[i]); }
            this.world.setPass('all'); this.scene = this.world.scene();
            // (Fighters made ahead of it, `shelf`, go and stand in it.)
            for (const record of this.models.values()) if (record.object) (this.world.modelsGroup ? this.world.modelsGroup() : this.scene).add(record.object);
            // Reflections see the battle's props and battlers, the lead actor first in a mirror.
            this.world.guestModels = () => this.models.values();
            this.world.guestSubject = () => this.models.get('actor:0') || this.billboards.get('actor:0') || null;
            if (!standing) this.scene.background = new T.Color(0x171a21);
            this.camera = this.settings.projection === '2d' ? new T.OrthographicCamera(-12,12,7,-7,.1,2000) : R.createCamera({ fov: 40 });
            // On the game's own WebGL context when the map's viewport shares it: the room is that view's
            // guest (Viewport.renderGuest), drawn through the map's own pipeline into a pass PIXI samples,
            // and nothing is copied. Else its own canvas (no MSAA: the map's passes draw without it),
            // copied onto the battle's sprite each frame.
            const canShare = R.battleRoomShared !== false && (R.sharedContextAvailable?.() || R.isWebGPU?.());
            const viewport = canShare ? R.acquireViewport?.() : null;
            this.view = viewport && (viewport.isShared?.() || viewport.isWebGPU?.()) ? viewport : null;
            if (this.view) this.renderer = this.view.renderer();
            else {
                this.renderer = new T.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: true });
                this.renderer.setPixelRatio(1);
                R.setShaderErrorChecks?.(this.renderer);
                R.IntegerSort?.install?.(this.renderer);
            }
            this.resize(960, 540);
            // What the world picks by where it is seen from (its detail, its plants, its neighbors) is picked from here.
            if (standing) this.view.setScene(this.scene, this.camera);
            // On the game's shared WebGL context, pack into the shared light uniforms so materials keep
            // SceneUniformBlock (UBO) and get a 100% shader program cache hit with the exploration map.
            this.uniforms = (this.view && R.lightUniforms) ? R.lightUniforms() : {
                rrLightCount: {value:0}, rrAmbient:{value:new Float32Array([1,1,1])},
                rrLightPos:{value:new Float32Array(R.SHADER_LIGHTS*4)}, rrLightColor:{value:new Float32Array(R.SHADER_LIGHTS*4)},
                rrLightAim:{value:new Float32Array(R.SHADER_LIGHTS*4)}, rrLightShadow:{value:new Float32Array(R.SHADER_LIGHTS).fill(-1)},
                rrLightGridEnabled:{value:0}
            };
            // Lit from these and not the map's: the map's light split has no part in this scene (HalfLight.begin).
            this.scene.userData.rrOwnLights = true;
            if (!standing) this.light(this.scene);
            let props = R.mapProps(this.map);
            if (standing) { const own = R.StandingMap.ownProps(standing); props = props.filter(p => own.has(p.id)); }
            if (props.length > 24) {
                const dist2 = p => {
                    const dx = (Number(p.x) || 0) - arenaX, dz = (Number(p.y) || 0) - arenaZ;
                    return dx * dx + dz * dz;
                };
                if (this.settings.here) {
                    const maxD2 = 68 * 68;
                    props = props.filter(p => dist2(p) <= maxD2);
                }
                props = props.slice().sort((a, b) => dist2(a) - dist2(b));
            }
            // A prop's height is off the ground under it, as on the map (on a slope it stood sunk to the map's lowest).
            const ground = p => { try { const g = this.settings.projection !== '2d' && R.groundHeightAt ? R.groundHeightAt(this.map, p.x + .5, p.y + .5) : 0; return Number.isFinite(g) ? g : 0; } catch (error) { return 0; } };
            // Time-slice prop mounting in small batches so huge outdoor maps never block the main thread for 2+ seconds!
            const BATCH = 8;
            let batchStart = typeof performance !== "undefined" ? performance.now() : Date.now();
            for (let pi = 0; pi < props.length; pi += BATCH) {
                if (this.disposed) return false;
                await Promise.all(props.slice(pi, pi + BATCH).map(prop => this.addModel('prop:'+prop.id, prop, {...prop, z: (prop.z || 0) + ground(prop)})));
                const nowP = typeof performance !== "undefined" ? performance.now() : Date.now();
                if (pi + BATCH < props.length && (nowP - batchStart) >= (this.ahead && !this.hurry ? 5 : 14)) {
                    await (this.ahead && !this.hurry ? this.breathe() : new Promise(r => setTimeout(r, 0)));
                    batchStart = typeof performance !== "undefined" ? performance.now() : Date.now();
                }
            }
            this.buildMapMedia();
            if (this.view && this.view.isWebGPU && this.view.isWebGPU() && R.WebGPU && R.WebGPU.Materials) {
                R.WebGPU.Materials.prepareScene(this.scene);
                return true;
            }
            this.render(); return true;
        }
        light(object) {
            const R = root.Reactor3D, uniforms = this.uniforms, view = this;
            if (this.view && R.lightUniforms) {
                object.traverse(node => {
                    if (node.userData && node.userData.rrSkyDome) return;
                    for (const material of [node.material].flat().filter(Boolean)) {
                        if (material.userData && material.userData.rrSkyDome) continue;
                        R.litMaterial(material);
                    }
                });
                return;
            }
            object.traverse(node => {
                if (node.userData && node.userData.rrSkyDome) return;
                for (const material of [node.material].flat().filter(Boolean)) {
                    if (material.__battleRoomLight || (material.userData && material.userData.rrSkyDome)) continue;
                    R.litMaterial(material);
                    const compile = material.onBeforeCompile, key = material.customProgramCacheKey;
                    material.onBeforeCompile = function(shader, renderer) { compile.call(this, shader, renderer); Object.assign(shader.uniforms, uniforms); };
                    material.customProgramCacheKey = function() { return key.call(this) + '|battle-room' + (view._shadowed ? '|room-shadows' : ''); };
                    material.__battleRoomLight = true; material.needsUpdate = true; R.touchMaterial?.(material);
                }
            });
        }
        /** What a Battler Motion step names to play a motion of the shared motion library: `library:` and its id. */
        static get LIBRARY_MOTION(){return 'library:';}
        /**
         * A motion of the shared motion library named by a Battler Motion step (`library:<id>`), played by a rigged
         * humanoid that carries the library (Reactor3D.attachLibraryMotions) without a rule of the model's own for it:
         * the rule is added to this battler's own list, once, looping until another motion takes over (owner,
         * 2026-12-13: any motion of the library should be choosable for a battler, its idle among them).
         */
        static libraryRule(record,name){
            const R=root.Reactor3D,prefix=BattleRoomView.LIBRARY_MOTION,text=String(name||'');
            if(!text.startsWith(prefix)||!record?.binding||!Array.isArray(record.rules)||!R?.readModelAnimationRules)return;
            if(record.rules.some(r=>r.trigger==='action'&&r.name===text))return;
            const id=text.slice(prefix.length),clip=(R.LIBRARY_CLIP_PREFIX||'')+id;
            if(!(record.binding.clips||[]).some(c=>c&&c.name===clip))return;
            record.rules.push(...R.readModelAnimationRules({animations:[{type:'clip',trigger:'action',name:text,library:id,repeat:true}]},record.binding.clips));
            // The binding keeps its clip rules by the list they came from (applyModelAnimation): read again.
            record.binding._clipRulesFor=null;
        }
        static prepareMotions(record) {
            if (!record?.binding || record._battleMotionsReady) return;
            record._battleMotionsReady=true;
            const R=root.Reactor3D,T=root.THREE,binding=record.binding;
            record.rules=record.rules.slice();binding.clips=binding.clips.slice();
            const has=name=>record.rules.some(r=>r.trigger==='action'&&r.name.toLowerCase()===name);
            const attackFallback=()=>{const punch=record.rules.find(r=>r.trigger==='action'&&r.name.toLowerCase()==='punch');if(punch&&!has('attack'))record.rules.push({...punch,name:'attack'});};attackFallback();
            for(const [name,trigger] of [['run','dashing'],['walk','walking']]) {
                const rule=record.rules.find(r=>r.type==='clip'&&r.trigger===trigger)||record.rules.find(r=>r.type==='clip'&&r.trigger==='moving');
                if(rule&&!has(name))record.rules.push({...rule,name,trigger:'action',repeat:true});
            }
            if(has('punch')&&has('item'))return;
            // Build one short jab for an available humanoid skeleton. Authored
            // Punch action rules win; these tracks live on this instance only.
            const bones=new Set();record.object.traverse(node=>{if(node.isSkinnedMesh)for(const bone of node.skeleton.bones)bones.add(bone);});
            const find=names=>[...bones].find(b=>names.some(name=>b.name.toLowerCase().replace(/^.*[:|]/,'')===name.toLowerCase()));
            const arm=find(['RightArm','RightUpperArm']),fore=find(['RightForeArm','RightLowerArm']),hand=find(['RightHand']);
            if(!arm||!fore||!hand||fore.parent!==arm||hand.parent!==fore)return;
            record.object.updateMatrixWorld(true);
            const worldQ=node=>node.getWorldQuaternion(new T.Quaternion());
            const rootQ=worldQ(record.object),armParent=worldQ(arm.parent),restArm=worldQ(arm),restFore=worldQ(fore);
            const direction=(a,b)=>b.getWorldPosition(new T.Vector3()).sub(a.getWorldPosition(new T.Vector3())).normalize();
            const upperDir=direction(arm,fore),lowerDir=direction(fore,hand);
            const pose=(upper,lower)=>{
                const aq=new T.Quaternion().setFromUnitVectors(upperDir,new T.Vector3(...upper).normalize().applyQuaternion(rootQ)).multiply(restArm);
                const fq=new T.Quaternion().setFromUnitVectors(lowerDir,new T.Vector3(...lower).normalize().applyQuaternion(rootQ)).multiply(restFore);
                return [armParent.clone().invert().multiply(aq),aq.clone().invert().multiply(fq)];
            };
            const windup=pose([0,-.8,.45],[0,.55,.8]),contact=pose([0,-.12,1],[0,-.02,1]);
            const times=[0,8/60,16/60,20/60,36/60],rest=[arm.quaternion.clone(),fore.quaternion.clone()];
            const add=(name,clipName,times,poses)=>{
                if(has(name))return;
                const tracks=[arm,fore].map((bone,i)=>new T.QuaternionKeyframeTrack(bone.uuid+'.quaternion',times,poses.map(p=>p[i]).flatMap(q=>q.toArray())));
                const clip=new T.AnimationClip(clipName,times.at(-1),tracks);binding.clips.push(clip);
                if(!binding.mixer)binding.mixer=new T.AnimationMixer(binding.root);
                record.rules.push(...R.readModelAnimationRules({animations:[{type:'clip',trigger:'action',name,clip:clip.name}]}));
            };
            add('punch','__reactor_unarmed_punch',times,[rest,windup,contact,contact,rest]);
            // The item starter releases at frame 12. Authored item motions win.
            const raised=pose([0,-.4,.8],[0,.9,.25]),release=pose([0,-.1,1],[0,.05,1]);
            add('item','__reactor_item_toss',[0,6/60,12/60,24/60],[rest,raised,release,rest]);attackFallback();
        }
        async addModel(key, spec, position) {
            const R = root.Reactor3D;
            const same=record=>['name','ext','file','texture','size','scale','variant'].every(k=>record.spec[k]===spec[k]);
            if(this.disposed)return;const existing=this.models.get(key);if(existing){if(same(existing))return;this.remove(key);}
            // A weapon made ahead of the battle (`ahead:`) is the one now asked for.
            if(key.startsWith('extra:'))for(const [name,made] of this.models)if(name.startsWith('ahead:')&&made.object&&same(made)){
                this.models.delete(name);this.models.set(key,made);made.spec=spec;made.object.visible=true;this.place(key,position);return;
            }
            const record = { spec, position: {...position}, object:null };
            this.models.set(key, record);
            try {
                const {template, sidecar} = await this.assets.model(spec);
                if (this.disposed || this.models.get(key) !== record || !template) return;
                const joinTransform = R.readModelTransform(sidecar, spec);
                const shareKey = key.startsWith('prop:') ? JSON.stringify([joinTransform && 'surface' in joinTransform ? joinTransform.surface : null, joinTransform && 'look' in joinTransform ? joinTransform.look : null, spec.variant || '']) : undefined;
                const object = shareKey ? R.cloneModelTemplate(template, { shareKey }) : R.cloneModelTemplate(template);
                record.template = template;
                R.applyModelTransform(object, joinTransform);
                const rig = R.readModelRig(sidecar);
                if (rig) R.applyModelRig(object, rig);
                else { R.carveModelParts(object, R.readModelParts(sidecar)); R.applyPivotOverrides(object, R.readModelPivots(sidecar)); }
                // A thing made to be held says where its grip, tip, barrel and trigger are (a Blade or Gun rig).
                const heldRig = R.readHeldRig?.(sidecar); if (heldRig) object.userData.__heldRig = heldRig;
                const e = template.userData.glbSize || {x:1,y:1,z:1};
                record.extent = e;
                record.scale = (spec.size || 2) * (spec.scale || 1) / Math.max(e.x,e.y,e.z,.001);
                object.scale.setScalar(record.scale);
                record.object = object; record.binding = R.prepareModelInstance(object, object.__reactorClips);
                record.rules = R.readModelAnimationRules(sidecar, object.__reactorClips); record.effects = R.readModelEffects(sidecar, spec);
                // A vehicle's seat and grips ride its parts, for the actor who sits on it.
                const points = R.readModelLandmarks?.(sidecar); if (points?.__rrVehicle) R.bindModelLandmarks(object, points);
                record.chosenEffects=new Set(R.propEffectList(spec));record.media=new Map();
                if(key.startsWith('prop:')){record.sequence=R.propAnimationList(spec);record.sequenceIndex=0;record.animationStart=this.frame;record.animationFrame=this.frame;}
                if (!key.startsWith('prop:') && !key.startsWith('event:')) BattleRoomView.prepareMotions(record);
                record.shadowSize = Math.max(e.x, e.z, .001) * record.scale * .85;
                this.light(object);
                if (!key.startsWith('prop:') && !key.startsWith('event:') && R.cutawayMarkMaterials) {
                    object.__rrCutBody = true;
                    object.__rrPriority = true;
                    R.cutawayMarkMaterials(object);
                    if (typeof object.traverse === 'function') object.traverse(n => {
                        const mats = Array.isArray(n.material) ? n.material : n.material ? [n.material] : null;
                        if (mats) for (const m of mats) if (m) {
                            m.__rrPriority = true;
                            // On WebGPU a fighter is drawn from the start by the shader that can dissolve it, so its fall
                            // waits for none.
                            if (R.isWebGPU?.() && !m.userData?.rrDissolve) (m.userData = m.userData || {}).rrDissolve = { value: -1e9 };
                        }
                    });
                }
                const hostGroup = this.world?.modelsGroup ? this.world.modelsGroup() : this.scene;
                hostGroup.add(object); this.ensureShadow(key, record); this.place(key, position);
                if (R.BareBones) R.BareBones.apply(object);
                if (R.FarParts && R.Quality?.trimParts) R.FarParts.apply(object, R.Quality.trimParts());
                // Models cast in the shared shadow rows: props hold still, battlers move.
                const isStaticProp = key.startsWith('prop:') && !(record.rules && record.rules.length) && !(record.sequence && record.sequence.length);
                record.isStaticProp = isStaticProp;
                if (isStaticProp) {
                    object.updateMatrixWorld(true);
                    record.matricesHeld = true;
                }
                if (R.Shadows && this.settings.projection !== '2d') R.Shadows.markCaster(object, !key.startsWith('prop:') || R.modelCasterMoves?.({ eventId: () => R.PROP_EVENT_BASE }, record.rules) || record.sequence?.length > 0);
            } catch (error) { record.error = String(error); this.assets.warn?.(error); }
        }
        place(key, position) {
            const record = this.models.get(key) || this.billboards.get(key);
            if (!record) return;
            record.moving=Math.hypot((record.position?.x||0)-position.x,(record.position?.y||0)-position.y)>.001;
            record.position = {...record.position, ...position};
            if (record.shadow) {
                const p = record.position, lift = Math.max(0, p.z || 0), size = (record.shadowSize || 1) * (p.scale || 1) / (1 + lift * .35);
                record.shadow.position.set(p.x + .5, .02, p.y + .5);
                record.shadow.scale.set(size, size, 1);
                record.shadowLift = lift;
            }
            if (record.object) {
                record.matricesHeld = false;
                const p = record.position;
                // Seen from above, a picture's height and its lift both read as
                // depth up the screen: a battler stands with its feet on its pose
                // (the flat battle's anchor), and a held or thrown picture, which
                // arrives with half its height already taken off z, sits centred
                // on its point. In 3D the same numbers are the picture's rise.
                const flat = this.settings?.projection === '2d' && record.billboard;
                record.object.position.set(p.x + .5, (p.z || 0) + (record.billboard ? record.height/2 : 0), p.y + .5 - (flat ? (p.z || 0) + record.height/2 : 0));
                if (!record.billboard && key.startsWith('prop:')) {
                    // Props store map direction and degree rotations; battler poses
                    // instead combine a normalized model with sequence-facing keys.
                    const R = root.Reactor3D, spec = R.normalizeModelSpec(R.propModelSpec(record.spec));
                    R.applyEventModelPose(record.object, spec, p.direction || 2);
                    const stretch = spec.stretch || [1, 1, 1];
                    record.object.scale.set(...stretch.map(axis => axis * record.scale));
                } else if (!record.billboard) {
                    if(p.frame){
                        // In a hand: turned in the hand's frame about its grip (Reactor3D.Held.orient, reactor_3d_models.js, which the map's held things use too).
                        root.Reactor3D.Held.orient(record,p);
                        return;
                    }
                    root.Reactor3D.applyEventModelPose(record.object,
                    {...record.spec,pitch:(record.spec.pitch||0)+(p.rotateX||0)*Math.PI/180,roll:(record.spec.roll||0)+(p.rotateZ||0)*Math.PI/180,yaw:(record.spec.yaw||0)+((p.facing||0)+(p.rotateY||0))*Math.PI/180},2,{preview:true,faceYaw:((p.facing||0)+(p.rotateY||0))*Math.PI/180});
                    record.object.scale.set(...['scaleX','scaleY','scaleZ'].map((axis,i)=>record.scale*(p.scale??1)*(p[axis]??1)*(record.spec.stretch?.[i]??1)));
                    // A held thing turns about its grip, not its feet: a
                    // model stands on its origin, so the point `pivotY` of
                    // the way up it (0 the base, .5 the middle) is brought
                    // to the placed position after the turn.
                    if (p.pivotY !== undefined && record.extent) {
                        const T = root.THREE, lift = (record.extent.y || 0) * Math.max(0, Math.min(1, p.pivotY)) * record.object.scale.y;
                        record.object.position.sub(new T.Vector3(0, lift, 0).applyQuaternion(record.object.quaternion));
                    }
                }
            }
        }
        /**
         * A flat picture standing in the room: `frame` of `source` (a canvas), `height` tiles tall. Its pixels
         * are copied and sent to the graphics card only when it is another picture: another frame, another
         * canvas, or, with the `bitmap` the canvas belongs to, that bitmap drawn on since (pictureStamp).
         * Without one it is copied every call.
         */
        billboard(key, source, frame, position, height = 2, bitmap = null) {
            const T = root.THREE; let r = this.billboards.get(key);
            // Loading battlers may expose a fraction of their 1px placeholder.
            // Canvas dimensions truncate to integers; never upload a zero-size frame.
            const width = Math.floor(frame?.width), heightPx = Math.floor(frame?.height);
            if (!source || !Number.isFinite(width) || !Number.isFinite(heightPx) || width < 1 || heightPx < 1) {
                if (r) r.object.visible = false;
                return;
            }
            if (!r) {
                const canvas = document.createElement('canvas');
                canvas.width = width; canvas.height = heightPx;
                const texture = new T.CanvasTexture(canvas); texture.colorSpace = T.SRGBColorSpace;
                texture.generateMipmaps = false; texture.minFilter = T.LinearFilter; (texture.userData ||= {}).rrLive = true;
                // A thrown or held thing drawn as a picture (a tracer, a grenade icon) is not dimmed by the room's fog or tone: it reads as its own colour at any distance.
                const material = new T.MeshBasicMaterial({map:texture,transparent:true,alphaTest:.1,side:T.DoubleSide,fog:!String(key).startsWith('extra:'),toneMapped:!String(key).startsWith('extra:')});
                const object = new T.Mesh(new T.PlaneGeometry(1,1),material);
                r = {object,texture,canvas,billboard:true,height}; this.billboards.set(key,r); this.scene.add(object);
                r.shadowSize = height * (width / Math.max(1, heightPx)) * .7; this.ensureShadow(key, r);
            }
            r.object.visible = true;
            const stamp = BattleRoomView.pictureStamp(bitmap), drawn = r.drawn;
            if (stamp < 0 || !drawn || drawn.source !== source || drawn.stamp !== stamp || drawn.x !== frame.x || drawn.y !== frame.y || drawn.width !== frame.width || drawn.height !== frame.height
                || r.canvas.width !== width || r.canvas.height !== heightPx) {
                // (The copy on the GPU keeps the size it was made with: another size needs a new one.)
                if (r.canvas.width !== width || r.canvas.height !== heightPx) { r.canvas.width=width;r.canvas.height=heightPx;r.texture.dispose(); }
                const ctx = r.canvas.getContext('2d');ctx.clearRect(0,0,r.canvas.width,r.canvas.height);
                ctx.drawImage(source,frame.x,frame.y,frame.width,frame.height,0,0,width,heightPx);r.texture.needsUpdate=true;
                r.drawn = { source, stamp, x: frame.x, y: frame.y, width: frame.width, height: frame.height };
            }
            r.height=height;r.object.scale.set(height*frame.width/frame.height*(position.scale??1)*(position.scaleX??1)*(position.flipX?-1:1),height*(position.scale??1)*(position.scaleY??1),1);
            // Sequence visuals are placed after render()'s own facing pass, so
            // the turn a held or thrown picture carries is applied here as
            // well; without it a swung weapon faced the camera at 0° whatever
            // its step said.
            this.place(key,position);r.object.quaternion.copy(this.camera.quaternion);r.object.rotateZ((position.rotateZ||0)*Math.PI/180);
        }
        /**
         * How many times `bitmap` has been drawn on since it was first asked about (every Bitmap draw tells its
         * texture to update), or -1 when that cannot be known (no bitmap). A new texture under the bitmap (its
         * canvas made from its image) counts as a change.
         */
        static pictureStamp(bitmap) {
            const base = bitmap && bitmap._baseTexture;
            if (!base || typeof base.update !== 'function') return -1;
            let watch = PICTURE_WATCH.get(bitmap);
            if (!watch || watch.base !== base) {
                watch = { base, changes: watch ? watch.changes + 1 : 0 };
                const update = base.update;
                base.update = function() { watch.changes++; return update.apply(this, arguments); };
                PICTURE_WATCH.set(bitmap, watch);
            }
            return watch.changes;
        }
        /**
         * The hand (or named bone) an attachment names, as a frame: its world
         * orientation and the forearm's direction (from the joint above it to
         * it, in the room), or null for an offset or a carved part.
         */
        static attachmentQuaternion(record, attachment, boneName) {
            if(!record?.object||(!boneName&&!['rightHand','leftHand'].includes(attachment)))return null;
            BattleRoomView.attachmentWorld(record,attachment,boneName);
            const node=record.attachmentBones?.get(boneName||attachment);if(!node)return null;
            const T=root.THREE;node.updateMatrixWorld?.(true);
            const quaternion=node.getWorldQuaternion(new T.Quaternion()),at=node.getWorldPosition(new T.Vector3());
            let forearm=null,elbow=null,shoulder=null;const parent=node.parent,joint=n=>!!n&&(n.isBone||n.userData?.__reactorRigBone||n.userData?.parts?.length);
            if(joint(parent)){elbow=parent.getWorldPosition(new T.Vector3());forearm=at.clone().sub(elbow);if(forearm.lengthSq()<1e-8)forearm=null;else forearm.normalize();if(joint(parent.parent))shoulder=parent.parent.getWorldPosition(new T.Vector3());}
            // The fist: where the fingers root when the file has them, else a little way on from the wrist; and toward the inside of the elbow, where a fist curls, when the arm bends.
            let fist=at.clone();const fingers=(node.children||[]).filter(c=>joint(c)&&c.getWorldPosition);
            if(node.userData?.__reactorPalm){fist=node.localToWorld(new T.Vector3().fromArray(node.userData.__reactorPalm));return {quaternion,forearm,fist};}
            if(fingers.length){const sum=new T.Vector3();for(const f of fingers)sum.add(f.getWorldPosition(new T.Vector3()));fist.lerp(sum.multiplyScalar(1/fingers.length),.7);}
            else if(forearm)fist.add(forearm.clone().multiplyScalar(.045*(record.extent&&record.scale?record.extent.y*record.scale:3)));
            if(forearm&&shoulder){const toShoulder=shoulder.clone().sub(elbow);const side=toShoulder.sub(forearm.clone().multiplyScalar(toShoulder.dot(forearm)));if(side.lengthSq()>1e-6)fist.add(side.normalize().multiplyScalar(.02*(record.extent&&record.scale?record.extent.y*record.scale:3)));}
            return {quaternion,forearm,fist};
        }
        /**
         * The far end of a carved part along its own length (a gun's muzzle),
         * in the room, carrying the part's current pose: the part's forward is
         * from the pivot of the part around it to its own pivot, and its
         * geometry's furthest point along that is the end.
         */
        static partEndWorld(record, partName) {
            const T=root.THREE,wanted=String(partName).toLowerCase(),meshes=record.binding?.meshes||[];let own=null,parentPivot=null;
            for(const e of meshes){const i=e.parts.findIndex(p=>String(p.name).toLowerCase()===wanted);if(i<0)continue;if(!own&&e.parts[i].pivot)own={pivot:e.parts[i].pivot,entry:e};if(!parentPivot&&i+1<e.parts.length&&e.parts[i+1].pivot)parentPivot=e.parts[i+1].pivot;}
            if(!own)return null;
            const pivot=new T.Vector3().fromArray(own.pivot),forward=parentPivot?pivot.clone().sub(new T.Vector3().fromArray(parentPivot)):new T.Vector3(1,0,0);if(forward.lengthSq()<1e-8)forward.set(1,0,0);forward.normalize();
            const frame=record.binding.root||record.object;frame.updateMatrixWorld(true);const toModel=new T.Matrix4().copy(frame.matrixWorld).invert();
            let far=0;const v=new T.Vector3();
            for(const e of meshes){if(String(e.parts[0]?.name).toLowerCase()!==wanted||!e.mesh.geometry?.attributes?.position)continue;const m=new T.Matrix4().multiplyMatrices(toModel,e.mesh.matrixWorld),position=e.mesh.geometry.attributes.position,stride=Math.max(1,Math.floor(position.count/2000));
                for(let i=0;i<position.count;i+=stride){v.fromBufferAttribute(position,i).applyMatrix4(m);far=Math.max(far,v.sub(pivot).dot(forward));}}
            // The end rides the part's own mesh, so a turned turret's muzzle turns with it.
            const local=pivot.clone().add(forward.multiplyScalar(far)),acc=own.entry.mesh.matrixWorld.clone().multiply(new T.Matrix4().copy(own.entry.mesh.matrix).invert());
            return local.applyMatrix4(frame.matrixWorld.clone().invert().multiply(acc).multiply(frame.matrixWorld)).applyMatrix4(frame.matrixWorld);
        }
        static attachmentWorld(record, attachment, boneName, mode) {
            if(!record?.object||(!boneName&&!['rightHand','leftHand'].includes(attachment)))return null;
            if(mode==='end'&&boneName&&record.binding){const end=BattleRoomView.partEndWorld(record,boneName);if(end)return end;}
            const name=boneName||attachment,cache=record.attachmentBones||=(new Map());
            if(!cache.has(name)){
                // (Mixamo's joints are "mixamorig:RightHand" in one file and "mixamorig_RightHand" in the next: Max Triton's hands were not found, and his gun hung in his chest with his arms at his sides.)
                const normalize=value=>String(value).toLowerCase().replace(/^.*[:|]/,'').replace(/[^a-z0-9]/g,'').replace(/^mixamorig\d*/,'');
                const wanted=boneName?[normalize(boneName)]:attachment==='leftHand'?['lefthand','handl','lhand']:['righthand','handr','rhand'];let found=null,any=null;
                // A rigged model keeps the file's own skeleton beside the rig
                // that actually moves it; the rig's bone is the hand that moves.
                record.object.traverse(node=>{if(!wanted.includes(normalize(node.name)))return;if(!any)any=node;if(!found&&(node.userData?.__reactorRigBone||node.userData?.parts?.length))found=node;});cache.set(name,found||any);
            }
            const bone=cache.get(name);
            if(!bone&&boneName&&record.binding){
                // A carved part (a tank's gun) is not a node: its pivot, in the model's frame, is the point.
                const wanted=String(boneName).toLowerCase();for(const e of record.binding.meshes){const part=e.parts.find(p=>String(p.name).toLowerCase()===wanted&&p.pivot);if(part){const frame=record.binding.root||record.object;frame.updateMatrixWorld(true);return new root.THREE.Vector3().fromArray(part.pivot).applyMatrix4(frame.matrixWorld);}}
            }
            if(!bone)return null;
            record.object.updateMatrixWorld(true);return bone.getWorldPosition(new root.THREE.Vector3());
        }
        /** The hand's world orientation for a held step on a battler, or null when it is not held in a hand. */
        attachmentFrame(key, step) {
            const record=this.models.get(key);if(!record||!step?.attachment||step.attachment==='offset'||step.attachment==='center')return null;
            return BattleRoomView.attachmentQuaternion(record,step.attachment,step.bone);
        }
        /**
         * Bends an arm so its hand lands on a point (two-bone reach in the
         * room): the upper arm turns so the elbow sits on the shoulder-to-
         * point line, off toward where it already bends and downward, then
         * the forearm turns to the point. Works on the joints the pose rules
         * already move, after them, for this frame.
         */
        reachArm(key, side, target, {down=.5}={}) {
            return root.Reactor3D.Held.reachArm(this.models.get(key),side,target,down);
        }
        /**
         * Holds a shown weapon the way its step asks: aimed, the shooting arm
         * reaches down the line to the target so the barrel (laid along that
         * line) points at it and the stock sits back by the shoulder; the
         * answer is the hand frame to place the item with.
         */
        holdAim(ownerKey, heldKey, step, at) {
            const goal=at?new root.THREE.Vector3(at.x+.5,(at.z||0)+(at.height??1.2),at.y+.5):null;
            return root.Reactor3D.Held.aim(this.models.get(ownerKey),this.models.get(heldKey),step,goal,this);
        }
        /**
         * Holds a shown weapon for this frame, in order: the aiming arm reaches
         * (bending the arm), the hand's point is read from the bent arm, the
         * item is placed there in the hand's frame, then the other hand takes
         * it. Returns the hand point in room tiles.
         */
        holdHeld(ownerKey, heldKey, step, ownerPose, at, placement) {
            // The order and the hand's part of it are Reactor3D.Held's (reactor_3d_models.js); the room places the thing between the two halves.
            const H=root.Reactor3D.Held,owner=this.models.get(ownerKey),held=this.models.get(heldKey);
            const goal=at?new root.THREE.Vector3(at.x+.5,(at.z||0)+(at.height??1.2),at.y+.5):null,{frame,fist}=H.begin(owner,held,step,goal,placement,this);
            const p=fist?{x:fist.position.x-.5,y:fist.position.z-.5,z:fist.position.y}:this.attachmentPoint(ownerKey,step,ownerPose);if(!p)return null;
            this.place(heldKey,{...placement,x:p.x,y:p.y,z:p.z,frame});
            H.finish(owner,held,step,frame,fist,placement.visible!==false,this);
            return p;
        }
        /** Where a held model's tip (a muzzle, a blade point) is, in room tiles, or null. */
        heldTipPoint(heldKey) {
            const T=root.THREE,R=root.Reactor3D,held=this.models.get(heldKey);if(!held?.object||held.object.visible===false)return null;
            const shape=R.heldShape(held.object);if(!shape)return null;held.object.updateMatrixWorld(true);
            const tip=new T.Vector3().fromArray(shape.base).add(new T.Vector3().fromArray(shape.axis).multiplyScalar(shape.length)).applyMatrix4(held.object.matrixWorld);
            return {x:tip.x-.5,y:tip.z-.5,z:tip.y};
        }
        /** The other hand takes the held thing a little way out along it, as far as an arm reaches. */
        holdBoth(ownerKey, heldKey, step) {
            root.Reactor3D.Held.both(this.models.get(ownerKey),this.models.get(heldKey),step,this);
        }
        attachmentPoint(key, step, pose) {
            const record=this.models.get(key)||this.billboards.get(key),p=pose||record?.position||{x:0,y:0,z:0},world=BattleRoomView.attachmentWorld(record,step.attachment,step.bone,step.type==='projectile'?'end':undefined);
            if(world){
                // A hand bone sits at the wrist; a handle goes in the fist.
                if(!step.bone&&['rightHand','leftHand'].includes(step.attachment)){const frame=BattleRoomView.attachmentQuaternion(record,step.attachment,'');if(frame?.fist)world.copy(frame.fist);}
                return {x:world.x-.5+(step.x||0)*Math.sign(p.facing||1),y:world.z-.5+(step.y||0),z:world.y+(step.z||0)};
            }
            const height=record?.billboard?record.height*(p.scale||1):(record?.spec?.size||2)*(p.scale||1),width=record?.billboard?height*record.canvas.width/record.canvas.height:height*.5;
            return root.ReactorBattleData.attachmentPoint(p,step,width,height);
        }
        sequenceBillboard(key,source,frame,point,step={}) {
            const scale=step.scale??1,height=frame.height/48*scale,width=frame.width/48*scale;
            this.billboard(key,source,frame,{x:point.x,y:point.y,z:point.z-height/2,rotateZ:-(step.rotation||0),flipX:!!step.flipX,behind:step.layer==='behind',ownerKey:step.ownerKey||null},height);
            const record=this.billboards.get(key);if(!record)return;
            const q=this.camera.quaternion.clone().multiply(new root.THREE.Quaternion().setFromAxisAngle(new root.THREE.Vector3(0,0,1),-(step.rotation||0)*Math.PI/180));
            const offset=new root.THREE.Vector3((.5-(step.gripX??.5))*width,((step.gripY??.5)-.5)*height,0).applyQuaternion(q);record.object.position.add(offset);
            record.object.material.opacity=step.opacity??1;record.object.visible=step.visible!==false;
        }
        /**
         * A soft disc of shade under a battler, the way the engine draws one
         * under a side-view actor. The room draws with its own renderer, which
         * the map's shadow atlas does not serve, so this is the shadow a
         * battler gets: on the floor beneath its feet, smaller and fainter the
         * higher it jumps, gone when the battler is. Props and thrown things
         * cast none; the flat 2D layout draws none.
         */
        static shadowTexture() {
            if (BattleRoomView._shadowTexture) return BattleRoomView._shadowTexture;
            const T = root.THREE, size = 64, data = new Uint8Array(size * size * 4);
            for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
                const dx = (x + .5) / size * 2 - 1, dy = (y + .5) / size * 2 - 1, d = Math.sqrt(dx * dx + dy * dy);
                const a = d >= 1 ? 0 : Math.pow(1 - d, 1.6) * 255;
                const i = (y * size + x) * 4; data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; data[i + 3] = Math.round(a);
            }
            const texture = new T.DataTexture(data, size, size); texture.needsUpdate = true;
            BattleRoomView._shadowTexture = texture;
            return texture;
        }
        /** Ids for the models' effect lights, one per effect for the room's life: a shadow row follows its light by id. */
        static lightIds = 0;
        static wantsShadow(key, settings) {
            return !/^(prop|event|extra):/.test(String(key)) && settings?.projection !== '2d';
        }
        ensureShadow(key, record) {
            const T = root.THREE;
            if (!T || !this.scene || record.shadow || !BattleRoomView.wantsShadow(key, this.settings)) return;
            const material = new T.MeshBasicMaterial({ map: BattleRoomView.shadowTexture(), transparent: true, depthWrite: false, opacity: .55, fog: false });
            const mesh = new T.Mesh(new T.PlaneGeometry(1, 1), material);
            mesh.rotation.x = -Math.PI / 2; mesh.renderOrder = 1; mesh.userData.__reactorOverlay = true; mesh.name = 'shadow:' + key;
            record.shadow = mesh; this.scene.add(mesh);
        }
        updateShadow(record) {
            const shadow = record.shadow, object = record.object; if (!shadow) return;
            if (!object || object.visible === false || (this._shadowed && !record.billboard)) {
                shadow.visible = false;
                return;
            }
            let opacity = 1;
            if (object) object.traverse(node => { const m = node.material; if (opacity === 1 && m && !Array.isArray(m) && m.transparent) opacity = m.opacity; });
            if (record.dissolve) opacity = Math.min(opacity, record.dissolveShadow ?? 1);
            shadow.visible = opacity > .02;
            shadow.material.opacity = .55 * Math.min(1, opacity) / (1 + (record.shadowLift || 0) * .6);
        }
        /**
         * Ash and Ember for a model: the Collapse Effect trait's dissolves,
         * which in a flat battle cut the sprite's bitmap into shards. Here
         * the model's surface is sampled into shards coloured from its own
         * textures and released on a wave from the feet up, each drifting,
         * curling, shrinking and fading, while the model itself is eaten
         * from the feet up behind them. Ember tints the shards towards fire
         * and adds additive sparks. Returns how many frames it lasts, or 0
         * when the key has no drawn model; the caller keeps the engine's
         * collapse running that long so the battle waits for it.
         */
        startDissolve(key, presetName) {
            const T = root.THREE, record = this.models.get(key);
            if (!T || !record?.object || !this.scene) return 0;
            if (record.dissolve) return record.dissolve.duration;
            const preset = BattleRoomView.DISSOLVE[presetName] || BattleRoomView.DISSOLVE.ash;
            const object = record.object; object.updateMatrixWorld(true);
            const box = new T.Box3().setFromObject(object);
            if (!Number.isFinite(box.min.y) || !Number.isFinite(box.max.y)) return 0;
            const height = Math.max(.05, box.max.y - box.min.y);
            const wanted = preset.count || Math.round(Math.min(6000, Math.max(1200, height * 2500)));
            const shards = BattleRoomView.surfaceShards(object, wanted, T);
            if (!shards) return 0;
            const count = shards.count, delay = new Float32Array(count), seed = new Float32Array(count), size = new Float32Array(count);
            const centre = box.getCenter(new T.Vector3());
            const burstRadius = Math.max(.001, box.getSize(new T.Vector3()).length() / 2);
            for (let i = 0; i < count; i++) {
                const y = shards.position[i * 3 + 1];
                if (preset.burst) {
                    // The break opens outward from the middle, so a shard's turn
                    // comes by how far out it sits, not by how high.
                    const dx = shards.position[i * 3] - centre.x, dy = y - centre.y, dz = shards.position[i * 3 + 2] - centre.z;
                    delay[i] = Math.hypot(dx, dy, dz) / burstRadius * preset.waveSpread * .55 + Math.random() * preset.waveSpread * .45;
                } else {
                    delay[i] = (y - box.min.y) / height * preset.waveSpread + Math.random() * 6;
                }
                seed[i] = Math.random() * 1000; size[i] = height * preset.shardSize * (.7 + Math.random() * .6);
            }
            const geometry = new T.BufferGeometry();
            geometry.setAttribute('position', new T.BufferAttribute(shards.position, 3));
            geometry.setAttribute('color', new T.BufferAttribute(shards.color, 3));
            geometry.setAttribute('aDelay', new T.BufferAttribute(delay, 1));
            geometry.setAttribute('aSeed', new T.BufferAttribute(seed, 1));
            geometry.setAttribute('aSize', new T.BufferAttribute(size, 1));
            let points;
            if (preset.fragments) {
                // Glass breaks into polygons, so the shard layer is real geometry
                // rather than point sprites, which are square whatever the mask.
                points = new T.Mesh(
                    BattleRoomView.fragmentGeometry(shards, height * (preset.fragmentSize || .03), T, preset.spin === undefined ? .22 : preset.spin),
                    BattleRoomView.fragmentMaterial(T, preset, centre, this.uniforms, box.min.y));
            } else {
                points = new T.Points(geometry, BattleRoomView.shardMaterial(T, preset, false, centre));
            }
            points.frustumCulled = false; points.renderOrder = 5; points.userData.__reactorOverlay = true;
            this.scene.add(points);
            let sparks = null;
            if (preset.spark && preset.spark.count > 0) {
                const s = preset.spark;
                const n = Math.min(s.count, count), sp = new Float32Array(n * 3), sc = new Float32Array(n * 3), sd = new Float32Array(n), ss = new Float32Array(n), sz = new Float32Array(n);
                for (let i = 0; i < n; i++) {
                    const from = Math.floor(Math.random() * count);
                    sp.set(shards.position.subarray(from * 3, from * 3 + 3), i * 3); sc.set(s.colour, i * 3);
                    sd[i] = delay[from] + Math.random() * 4; ss[i] = Math.random() * 1000; sz[i] = height * preset.shardSize * s.size;
                }
                const g = new T.BufferGeometry();
                g.setAttribute('position', new T.BufferAttribute(sp, 3)); g.setAttribute('color', new T.BufferAttribute(sc, 3));
                g.setAttribute('aDelay', new T.BufferAttribute(sd, 1)); g.setAttribute('aSeed', new T.BufferAttribute(ss, 1)); g.setAttribute('aSize', new T.BufferAttribute(sz, 1));
                sparks = new T.Points(g, BattleRoomView.shardMaterial(T, preset, true, centre)); sparks.frustumCulled = false; sparks.renderOrder = 6; sparks.userData.__reactorOverlay = true;
                this.scene.add(sparks);
            }
            record.dissolve = { points, sparks, preset, start: this.frame, duration: Math.round(preset.waveSpread + preset.shardLife + 8), minY: box.min.y, maxY: box.max.y, done: false };
            this.updateDissolve(record);
            return record.dissolve.duration;
        }
        /** Advance one model's dissolve: the wave front eats the model, the shards' clock runs, and at the end the model is gone and the shards are freed. */
        updateDissolve(record) {
            const d = record.dissolve; if (!d) return;
            const t = this.frame - d.start, preset = d.preset;
            // The front leads the shards a little so a shard is never seen leaving a surface that still stands.
            const front = d.minY + (d.maxY - d.minY) * Math.min(1.05, (t + 2) / preset.waveSpread);
            record.object?.traverse(node => { for (const m of [node.material].flat().filter(Boolean)) { const u = m.userData?.rrDissolve || (m.userData = m.userData || {}, m.userData.rrDissolve = { value: -1e9 }); if (!m.__rrDissolving) { m.__rrDissolving = true; m.needsUpdate = true; } if (u.value !== front) { u.value = front; root.Reactor3D?.touchMaterial?.(m); } } });
            record.dissolveShadow = Math.max(0, 1 - t / preset.waveSpread);
            const tall = this.passSize().height || 624;
            const scale = this.camera?.isOrthographicCamera ? tall / Math.max(.001, (this.camera.top - this.camera.bottom)) : tall / (2 * Math.tan(((this.camera?.fov || 40) * Math.PI) / 360));
            for (const p of [d.points, d.sparks]) if (p) {
                const u = p.material.uniforms; u.uTime.value = t;
                if (u.uScale) { u.uScale.value = scale; u.uOrtho.value = this.camera?.isOrthographicCamera ? 1 : 0; }
            }
            if (t >= d.duration && !d.done) {
                d.done = true;
                if (record.object) record.object.visible = false;
                for (const p of [d.points, d.sparks]) if (p) { p.removeFromParent(); p.geometry.dispose(); p.material.dispose(); }
                d.points = d.sparks = null;
            }
        }
        static get DISSOLVE() {
            return BattleRoomView._dissolve || (BattleRoomView._dissolve = {
                // A spark layer is described, not coded: `spark` scales the
                // shard numbers (life, size, buoyancy, curl) and sets its own
                // fade, `peak` (the highest alpha one spark reaches) and
                // `core` (the radius that stays at full strength). A blob that
                // saturates on its own reads as hot grit; one that peaks below
                // full with no core lets overlapping sparks accumulate, and
                // accumulation is what the eye reads as glow -- which is the
                // whole difference between Ember and Wisp.
                ash:   { waveSpread: 45, shardLife: 70, shardSize: .022, buoyancy: .010, curl: .12, curlFrequency: .11, fadePower: 2,   tint: [0, 0, 0],       tintStrength: 0,   spark: null },
                ember: { waveSpread: 45, shardLife: 70, shardSize: .022, buoyancy: .022, curl: .25, curlFrequency: .16, fadePower: 1.6, tint: [1, .35, .12],   tintStrength: .85,
                         spark: { count: 500, colour: [1, .55, .25], life: .55, size: .5, buoyancy: 2.4, curl: .6, fade: 1.2, peak: 1, core: .3 } },
                wisp:  { waveSpread: 45, shardLife: 70, shardSize: .026, buoyancy: .012, curl: .16, curlFrequency: .09, fadePower: 1.7, tint: [.37, .91, .66], tintStrength: .85,
                         spark: { count: 600, colour: [.55, 1, .8], life: 1.3, size: 1.1, buoyancy: .8, curl: .5, fade: 1.3, peak: .55, core: 0 } },
                // Glass, the counterpart of the sprite's Shatter: the three
                // above are dissolves, where a wave climbs the model and what
                // it passes drifts off. This one breaks -- every shard leaves
                // at once, thrown out from the middle and falling, keeping its
                // size and its own colour. `hard` cuts each one as a sharp
                // fragment instead of a soft blob.
                shatter: { waveSpread: 3, shardLife: 115, shardSize: .030, buoyancy: 0, curl: 0, curlFrequency: 0, fadePower: .45, tint: [0, 0, 0], tintStrength: 0,
                         burst: .0032, gravity: .00075, shrink: 0, hard: 1, settle: 30,
                         // Few and large, so each piece is a recognisable plate of
                         // the model rather than grit, and `hold` keeps them in
                         // place for a beat before they let go.
                         fragments: true, count: 700, fragmentSize: .05, glint: .22, hold: 1.5, spin: .09,
                         spark: { count: 260, colour: [.87, .95, 1], life: .25, size: .45, buoyancy: 1.6, curl: .4, fade: 2.4, peak: 1, core: .35 } }
            });
        }
        /**
         * Points on the model's surface, area-weighted over its triangles
         * (skinned meshes read as posed), each coloured from the material's
         * texture at that spot when its pixels can be read, else from the
         * material's colour times any vertex colour. World space.
         */
        static surfaceShards(object, count, T) {
            const triangles = [];
            let total = 0;
            const v = new T.Vector3(), a = new T.Vector3(), b = new T.Vector3(), c = new T.Vector3();
            object.traverse(node => {
                if (!node.isMesh || !node.geometry || node.userData?.__reactorOverlay || node.visible === false) return;
                const geometry = node.geometry, position = geometry.getAttribute('position'); if (!position) return;
                const index = geometry.getIndex(), n = index ? index.count : position.count;
                const read = node.isSkinnedMesh && typeof node.getVertexPosition === 'function' ? i => node.getVertexPosition(i, v) : i => v.fromBufferAttribute(position, i);
                const uv = geometry.getAttribute('uv'), colors = geometry.getAttribute('color'), groups = geometry.groups?.length ? geometry.groups : [{ start: 0, count: n, materialIndex: 0 }];
                for (const group of groups) {
                    const material = Array.isArray(node.material) ? node.material[group.materialIndex] : node.material;
                    const end = Math.min(n, group.start + group.count);
                    for (let i = group.start; i + 2 < end; i += 3) {
                        const ia = index ? index.getX(i) : i, ib = index ? index.getX(i + 1) : i + 1, ic = index ? index.getX(i + 2) : i + 2;
                        read(ia); a.copy(v).applyMatrix4(node.matrixWorld); read(ib); b.copy(v).applyMatrix4(node.matrixWorld); read(ic); c.copy(v).applyMatrix4(node.matrixWorld);
                        const area = b.clone().sub(a).cross(c.clone().sub(a)).length() / 2;
                        if (!(area > 0)) continue;
                        total += area;
                        triangles.push({ ax: a.x, ay: a.y, az: a.z, bx: b.x, by: b.y, bz: b.z, cx: c.x, cy: c.y, cz: c.z, cumulative: total, material, uv: uv ? [uv.getX(ia), uv.getY(ia), uv.getX(ib), uv.getY(ib), uv.getX(ic), uv.getY(ic)] : null, colors: colors ? [colors.getX(ia), colors.getY(ia), colors.getZ(ia), colors.getX(ib), colors.getY(ib), colors.getZ(ib), colors.getX(ic), colors.getY(ic), colors.getZ(ic)] : null });
                    }
                }
            });
            if (!triangles.length || !(total > 0)) return null;
            const position = new Float32Array(count * 3), color = new Float32Array(count * 3), normal = new Float32Array(count * 3);
            const pick = value => { let lo = 0, hi = triangles.length - 1; while (lo < hi) { const mid = (lo + hi) >> 1; if (triangles[mid].cumulative < value) lo = mid + 1; else hi = mid; } return triangles[lo]; };
            for (let k = 0; k < count; k++) {
                const tri = pick(Math.random() * total);
                let r1 = Math.random(), r2 = Math.random(); if (r1 + r2 > 1) { r1 = 1 - r1; r2 = 1 - r2; }
                const r0 = 1 - r1 - r2;
                position[k * 3] = tri.ax * r0 + tri.bx * r1 + tri.cx * r2; position[k * 3 + 1] = tri.ay * r0 + tri.by * r1 + tri.cy * r2; position[k * 3 + 2] = tri.az * r0 + tri.bz * r1 + tri.cz * r2;
                const rgb = BattleRoomView.surfaceColour(tri, r0, r1, r2, T);
                color[k * 3] = rgb[0]; color[k * 3 + 1] = rgb[1]; color[k * 3 + 2] = rgb[2];
                const nx = (tri.by - tri.ay) * (tri.cz - tri.az) - (tri.bz - tri.az) * (tri.cy - tri.ay);
                const ny = (tri.bz - tri.az) * (tri.cx - tri.ax) - (tri.bx - tri.ax) * (tri.cz - tri.az);
                const nz = (tri.bx - tri.ax) * (tri.cy - tri.ay) - (tri.by - tri.ay) * (tri.cx - tri.ax);
                const len = Math.hypot(nx, ny, nz) || 1;
                normal[k * 3] = nx / len; normal[k * 3 + 1] = ny / len; normal[k * 3 + 2] = nz / len;
            }
            return { position, color, normal, count };
        }
        /**
         * The model's surface as a field of loose triangles: glass, not grit.
         *
         * A point sprite is a screen-aligned square however it is masked, which
         * reads as specks; a shard of glass has to be a real polygon that
         * tumbles. Each fragment is three vertices cut in the tangent plane of
         * the surface at a sampled point, at irregular angles and radii so no
         * two are the same shape, carrying the middle it turns about, the axis
         * it turns on and the colour the model wears there.
         */
        static fragmentGeometry(shards, size, T, spinRate = .22) {
            const count = shards.count, vertices = count * 3;
            const position = new Float32Array(vertices * 3), centre = new Float32Array(vertices * 3);
            const colour = new Float32Array(vertices * 3), axis = new Float32Array(vertices * 3), facing = new Float32Array(vertices * 3);
            const spin = new Float32Array(vertices), delay = new Float32Array(vertices), seed = new Float32Array(vertices);
            const n = new T.Vector3(), t1 = new T.Vector3(), t2 = new T.Vector3(), up = new T.Vector3(0, 1, 0), side = new T.Vector3(1, 0, 0);
            for (let i = 0; i < count; i++) {
                n.fromArray(shards.normal, i * 3);
                if (!Number.isFinite(n.x) || n.lengthSq() < .5) n.set(0, 0, 1);
                t1.crossVectors(n, Math.abs(n.y) > .9 ? side : up).normalize();
                t2.crossVectors(n, t1).normalize();
                const turn = Math.random() * Math.PI * 2, scale = size * (.6 + Math.random() * .9);
                const ax = Math.random() - .5, ay = Math.random() - .5, az = Math.random() - .5;
                const alen = Math.hypot(ax, ay, az) || 1;
                for (let v = 0; v < 3; v++) {
                    const at = (i * 3 + v) * 3;
                    // Irregular by construction: each corner takes its own angle and reach.
                    const angle = turn + v * 2.0944 + (Math.random() - .5) * .9, reach = scale * (.55 + Math.random() * .8);
                    position[at] = (t1.x * Math.cos(angle) + t2.x * Math.sin(angle)) * reach;
                    position[at + 1] = (t1.y * Math.cos(angle) + t2.y * Math.sin(angle)) * reach;
                    position[at + 2] = (t1.z * Math.cos(angle) + t2.z * Math.sin(angle)) * reach;
                    centre[at] = shards.position[i * 3]; centre[at + 1] = shards.position[i * 3 + 1]; centre[at + 2] = shards.position[i * 3 + 2];
                    colour[at] = shards.color[i * 3]; colour[at + 1] = shards.color[i * 3 + 1]; colour[at + 2] = shards.color[i * 3 + 2];
                    axis[at] = ax / alen; axis[at + 1] = ay / alen; axis[at + 2] = az / alen;
                    facing[at] = n.x; facing[at + 1] = n.y; facing[at + 2] = n.z;
                    spin[i * 3 + v] = (Math.random() - .5) * spinRate; seed[i * 3 + v] = Math.random() * 1000;
                }
                // One delay for the whole fragment, or it would tear itself apart.
                const share = Math.random();
                for (let v = 0; v < 3; v++) { delay[i * 3 + v] = share; spin[i * 3 + v] = spin[i * 3]; seed[i * 3 + v] = seed[i * 3]; }
            }
            const geometry = new T.BufferGeometry();
            geometry.setAttribute('position', new T.BufferAttribute(position, 3));
            geometry.setAttribute('aCentre', new T.BufferAttribute(centre, 3));
            geometry.setAttribute('color', new T.BufferAttribute(colour, 3));
            geometry.setAttribute('aAxis', new T.BufferAttribute(axis, 3));
            geometry.setAttribute('aNormal', new T.BufferAttribute(facing, 3));
            geometry.setAttribute('aSpin', new T.BufferAttribute(spin, 1));
            geometry.setAttribute('aDelay', new T.BufferAttribute(delay, 1));
            geometry.setAttribute('aSeed', new T.BufferAttribute(seed, 1));
            return geometry;
        }
        /** The fragments' material: each shard turns about its own middle, is thrown out from the model's, and falls. */
        static fragmentMaterial(T, preset, centre, roomUniforms, floor) {
            const R = root.Reactor3D;
            const lit = !!(R && R.LightGrid && R.LIGHT_GLSL && roomUniforms);
            if (lit) { try { R.LightGrid.ensure(roomUniforms); } catch (error) { /* the room draws unlit */ } }
            const material = new T.ShaderMaterial({
                uniforms: {
                    uTime: { value: 0 }, uLife: { value: preset.shardLife }, uWave: { value: preset.waveSpread },
                    uBurst: { value: preset.burst || 0 }, uGravity: { value: preset.gravity || 0 },
                    uHold: { value: preset.hold === undefined ? 1 : preset.hold },
                    uFloor: { value: floor === undefined ? -1e9 : floor },
                    uSettle: { value: preset.settle === undefined ? 1e9 : preset.settle },
                    uFadePower: { value: preset.fadePower }, uCentre: { value: (centre || new T.Vector3()).clone() },
                    uTint: { value: new T.Vector3(...preset.tint) }, uTintStrength: { value: preset.tintStrength || 0 },
                    uGlint: { value: preset.glint === undefined ? .45 : preset.glint }
                },
                defines: lit ? { RR_LIT: '' } : {},
                vertexShader: [
                    'attribute vec3 aCentre; attribute vec3 aAxis; attribute vec3 aNormal; attribute float aSpin; attribute float aDelay; attribute float aSeed;',
                    'uniform float uTime, uLife, uWave, uBurst, uGravity, uHold, uFloor, uSettle; uniform vec3 uCentre;',
                    'varying vec3 vColor; varying float vRemaining; varying vec3 vNormalV; varying vec3 vRRWorldPos;',
                    // Rodrigues: turn a corner about the shard's own axis.
                    'vec3 turn(vec3 v, vec3 k, float a) { return v * cos(a) + cross(k, v) * sin(a) + k * dot(k, v) * (1.0 - cos(a)); }',
                    'void main() {',
                    '  vec3 away = aCentre - uCentre;',
                    '  float reach = max(0.001, length(away));',
                    '  float delay = aDelay * uWave;',
                    '  float age = max(0.0, uTime - delay);',
                    '  vRemaining = clamp(1.0 - age / uLife, 0.0, 1.0);',
                    '  vColor = color;',
                    '  vec3 local = turn(position, aAxis, aSpin * age);',
                    // Not linear: a break holds, then opens. pow(age, uHold)
                    // barely moves a shard for the first frames and then throws it.
                    // The throw settles after a beat: a shard that lands stays where it fell.
                    '  float thrown = pow(min(age, uSettle), uHold) * (0.5 + 0.95 * fract(aSeed * 0.0137));',
                    '  vec3 middle = aCentre + (away / reach) * uBurst * thrown;',
                    '  middle.y -= uGravity * age * age;',
                    // Glass lands: a shard stops at the floor the model stood on and lies there.
                    '  middle.y = max(uFloor, middle.y);',
                    '  vRRWorldPos = (modelMatrix * vec4(middle + local, 1.0)).xyz;',
                    '  vec4 mv = modelViewMatrix * vec4(middle + local, 1.0);',
                    '  vNormalV = normalize(mat3(modelViewMatrix) * turn(aNormal, aAxis, aSpin * age));',
                    '  gl_Position = projectionMatrix * mv;',
                    '}'].join('\n'),
                fragmentShader: (lit ? R.LightGrid.glsl(R.LIGHT_GLSL) : '') + [
                    'uniform float uFadePower, uTintStrength, uGlint; uniform vec3 uTint;',
                    'varying vec3 vColor; varying float vRemaining; varying vec3 vNormalV;',
                    // The light block brings its own vRRWorldPos; declaring it twice will not compile.
                    lit ? '' : 'varying vec3 vRRWorldPos;',
                    'void main() {',
                    '  if (vRemaining <= 0.0) discard;',
                    '  vec3 colour = mix(vColor, uTint, uTintStrength);',
                    // Lit where the model stood, so a shard reads as a piece of it and not a dark chip.
                    '#ifdef RR_LIT',
                    '  colour *= rrLight(vRRWorldPos);',
                    '#endif',
                    // A face turned toward the eye catches the light, the way a turning shard of glass flashes.
                    '  float facing = abs(normalize(vNormalV).z);',
                    '  colour += vec3(smoothstep(0.86, 1.0, facing) * uGlint);',
                    '  gl_FragColor = vec4(colour, pow(vRemaining, uFadePower));',
                    '}'].join('\n'),
                vertexColors: true, transparent: true, side: T.DoubleSide, depthWrite: false
            });
            if (lit) for (const key of Object.keys(roomUniforms)) material.uniforms[key] = roomUniforms[key];
            return material;
        }
        /** The colour of a spot on a triangle: texture pixel when readable, times material colour and vertex colour. */
        static surfaceColour(tri, r0, r1, r2, T) {
            const material = tri.material, base = material?.color?.isColor ? [material.color.r, material.color.g, material.color.b] : [1, 1, 1];
            let rgb = base.slice();
            const pixels = tri.uv && material?.map ? BattleRoomView.texturePixels(material.map) : null;
            if (pixels) {
                let u = tri.uv[0] * r0 + tri.uv[2] * r1 + tri.uv[4] * r2, w = tri.uv[1] * r0 + tri.uv[3] * r1 + tri.uv[5] * r2;
                u -= Math.floor(u); w -= Math.floor(w); if (material.map.flipY !== false) w = 1 - w;
                const x = Math.min(pixels.width - 1, Math.floor(u * pixels.width)), y = Math.min(pixels.height - 1, Math.floor(w * pixels.height)), at = (y * pixels.width + x) * 4;
                const srgb = [pixels.data[at] / 255, pixels.data[at + 1] / 255, pixels.data[at + 2] / 255];
                // Texture pixels are sRGB; the shard colour attribute is linear, like the material's colour.
                rgb = srgb.map((s, i) => base[i] * (s <= .04045 ? s / 12.92 : Math.pow((s + .055) / 1.055, 2.4)));
            }
            if (tri.colors) for (let i = 0; i < 3; i++) rgb[i] *= tri.colors[i] * r0 + tri.colors[3 + i] * r1 + tri.colors[6 + i] * r2;
            return rgb;
        }
        /** A texture's pixels through a canvas, read once per texture; null where there is no document or the image cannot be drawn. */
        static texturePixels(texture) {
            const image = texture?.image; if (!image || typeof document === 'undefined') return null;
            const cache = BattleRoomView._texturePixels || (BattleRoomView._texturePixels = new WeakMap());
            if (cache.has(texture)) return cache.get(texture);
            let pixels = null;
            try {
                const width = image.naturalWidth || image.videoWidth || image.width, height = image.naturalHeight || image.videoHeight || image.height;
                if (width > 0 && height > 0) {
                    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
                    const context = canvas.getContext('2d', { willReadFrequently: true }); context.drawImage(image, 0, 0);
                    pixels = context.getImageData(0, 0, width, height);
                }
            } catch (_) { pixels = null; }
            cache.set(texture, pixels);
            return pixels;
        }
        /** The shard material: each point runs its own clock from its release, drifts up and curls, shrinks and fades; sparks are the additive kind. */
        static shardMaterial(T, preset, sparks, centre) {
            const s = preset.spark || { life: .55, size: .5, buoyancy: 2.4, curl: .6, fade: 1.2, peak: 1, core: .3 };
            return new T.ShaderMaterial({
                uniforms: { uTime: { value: 0 }, uScale: { value: 300 }, uOrtho: { value: 0 },
                    uLife: { value: sparks ? Math.round(preset.shardLife * s.life) : preset.shardLife },
                    uBuoyancy: { value: sparks ? preset.buoyancy * s.buoyancy : preset.buoyancy },
                    uCurl: { value: sparks ? preset.curl * s.curl : preset.curl },
                    uCurlFrequency: { value: preset.curlFrequency },
                    uFadePower: { value: sparks ? s.fade : preset.fadePower },
                    uTint: { value: new T.Vector3(...preset.tint) },
                    // A spark is already its own colour; only a shard walks to the preset's tint.
                    uTintStrength: { value: sparks ? 0 : preset.tintStrength },
                    uPeak: { value: sparks ? s.peak : 1 },
                    uCore: { value: sparks ? s.core : .3 },
                    uCentre: { value: (centre || new T.Vector3()).clone() },
                    // A spark is struck by the break, not thrown by it, so it keeps the drift the others have.
                    uBurst: { value: sparks ? 0 : (preset.burst || 0) },
                    uGravity: { value: sparks ? 0 : (preset.gravity || 0) },
                    uShrink: { value: preset.shrink === undefined ? .65 : preset.shrink },
                    uHard: { value: sparks ? 0 : (preset.hard || 0) } },
                vertexShader: [
                    'attribute float aDelay; attribute float aSeed; attribute float aSize;',
                    'uniform float uTime, uScale, uOrtho, uLife, uBuoyancy, uCurl, uCurlFrequency;',
                    'uniform float uBurst, uGravity, uShrink; uniform vec3 uCentre;',
                    'varying vec3 vColor; varying float vRemaining;',
                    'void main() {',
                    '  float age = uTime - aDelay;',
                    '  float remaining = clamp(1.0 - age / uLife, 0.0, 1.0);',
                    '  vRemaining = age > 0.0 ? remaining : 0.0; vColor = color;',
                    '  vec3 p = position;',
                    '  if (age > 0.0) {',
                    '    float t = age / uLife;',
                    '    p.y += uBuoyancy * age * (0.6 + 0.8 * t);',
                    '    p.x += uCurl * t * sin(aSeed + age * uCurlFrequency);',
                    '    p.z += uCurl * t * cos(aSeed * 1.7 + age * uCurlFrequency * 0.9);',
                    '    if (uBurst > 0.0) {',
                    '      vec3 away = position - uCentre;',
                    '      p += (away / max(0.001, length(away))) * uBurst * age * (0.5 + 0.95 * fract(aSeed * 0.0137));',
                    '      p.y -= uGravity * age * age;',   // a real fall, not a drift
                    '    }',
                    '  }',
                    '  vec4 mv = modelViewMatrix * vec4(p, 1.0);',
                    '  gl_Position = projectionMatrix * mv;',
                    '  float size = aSize * ((1.0 - uShrink) + uShrink * remaining) * uScale;',
                    '  gl_PointSize = vRemaining > 0.0 ? (uOrtho > 0.5 ? size : size / max(0.05, -mv.z)) : 0.0;',
                    '  if (vRemaining <= 0.0) gl_Position = vec4(2.0, 2.0, 2.0, 1.0);',
                    '}'].join('\n'),
                fragmentShader: [
                    'uniform float uFadePower, uTintStrength, uPeak, uCore, uHard; uniform vec3 uTint;',
                    'varying vec3 vColor; varying float vRemaining;',
                    'void main() {',
                    '  vec2 d = gl_PointCoord - 0.5;',
                    '  float soft = 1.0 - smoothstep(uCore, 0.5, length(d));',
                    // Glass reads as a cut fragment, so its mask has an edge rather than a falloff.
                    '  float hard = 1.0 - step(0.42, abs(d.x) + abs(d.y));',
                    '  float edge = mix(soft, hard, uHard);',
                    '  float alpha = pow(vRemaining, uFadePower) * edge * uPeak;',
                    '  if (alpha <= 0.002) discard;',
                    '  vec3 colour = mix(vColor, uTint, uTintStrength * (1.0 - vRemaining * 0.6));',
                    '  gl_FragColor = vec4(colour, alpha);',
                    '}'].join('\n'),
                vertexColors: true, transparent: true, depthWrite: false,
                blending: sparks ? T.AdditiveBlending : T.NormalBlending, toneMapped: !sparks
            });
        }
        remove(key) {
            const r = this.models.get(key) || this.billboards.get(key); if (!r) return;
            if (r.dissolve) { for (const p of [r.dissolve.points, r.dissolve.sparks]) if (p) { p.removeFromParent(); p.geometry.dispose(); p.material.dispose(); } r.dissolve = null; }
            for (const [id, play] of this.effectPlays) if (play.owner === r) { this.stopEffect(play); this.effectPlays.delete(id); }
            for(const media of r.media?.values()||[])this.stopMedia(media);
            this.models.delete(key);this.billboards.delete(key);
            if(r.shadow){r.shadow.removeFromParent();r.shadow.geometry.dispose();r.shadow.material.dispose();r.shadow=null;}
            r.object?.removeFromParent();r.binding?.mixer?.stopAllAction?.();
            r.object?.traverse(node => {for(const m of [node.material].flat().filter(Boolean))m.dispose();});
            // The room may draw on the map's own renderer, which lives on: its carved parts and bone textures go too.
            if(r.object&&r.template)root.Reactor3D.releaseModelInstance?.(r.object,r.template);
            if(r.billboard){r.object.geometry.dispose();r.texture.dispose();}
        }
        resize(width,height) { this.width=width;this.height=height;if(!this.view)this.renderer?.setSize(width,height,false); if(this.camera){this.camera.aspect=width/height;this.camera.updateProjectionMatrix();} }
        /**
         * On the shared context: what PIXI shows the room with, the view's own pass sprite (its small target
         * enlarged and sharpened as the map's passes are), laid over `width` by `height`. Made again by the
         * caller when the view's passes are (`passGeneration` changes: a new render scale, a resize).
         */
        passSprite(width=this.width,height=this.height) {
            const view=this.view,sprite=view.passSprite(root.Reactor3D.GUEST_SLOT);
            sprite.width=width;sprite.height=height;
            return sprite;
        }
        passGeneration() { return this.view?this.view.generation():0; }
        /**
         * The pixels the room's picture is drawn at: its own size on its own canvas; on the game's context the view's
         * pass (the screen at the view's render scale). What is sized in pixels follows it: an effect's own picture,
         * a dissolve's points.
         */
        passSize() {
            if(!this.view)return {width:this.width,height:this.height};
            this.view.resize();return this.view.targetSize();
        }
        /** The view's guest pass, let go with the room. */
        releaseTarget() { if(this.view)this.view.releaseSlot(root.Reactor3D.GUEST_SLOT); }
        /** three has driven the context: it forgets, and on the shared context PIXI does too. */
        releaseContext() { this.renderer.resetState(); if(this.view)this.view._resetPixi(); }
        cinematicEnabled(){return this.settings.cameraSource==='custom'&&this.settings.camera?.mode==='cinematic';}
        beginCinematicAction(user,targets){
            if(!this.cinematicEnabled()||!user){this.cinematicShot=null;this.cinematicTransition=null;return;}
            const position=key=>(this.models.get(key)||this.billboards.get(key))?.position;
            const a=position(user),b=position(targets[0]);if(!a)return;
            this.cinematicMove('in');this.cinematicLinger=null;
            this.cinematicShot={phase:'actor',start:this.frame,user,targets:[...new Set(targets)],yaw:b?root.ReactorBattleData.facingToward(a,b):a.facing||0};
        }
        /**
         * The next shot begins, from the picture shown now. How it gets there is settled when the new shot's first
         * pose is known (`cinematicArrive`), as a film would:
         *
         *   'in'   an action opens. From the overview the camera swoops down to the actor (`SWOOP_IN` frames or
         *          more for a long way); from another close shot it eases across when that is a short turn, and
         *          cuts when it would have to swing round the room.
         *   'cut'  the hit. A cut, unless the new shot is nearly the one shown (the camera rode in with a runner
         *          and is already on the target): a cut of a few tiles and under `JUMP_ARC` degrees reads as a
         *          skipped frame, so that is an ease too. A cut moments after another is an ease, so three
         *          pictures never flash by in a row.
         *   'out'  back to the saved overview: the camera pulls up and away over `SWOOP_OUT` frames or more.
         *
         * (Every one of these was a cut until 2026-11-13: three a action, an action every second or two.)
         */
        cinematicMove(kind){
            const shown=this.cinematicShown;
            const soon=this.cinematicCutFrame!==undefined&&this.frame>=this.cinematicCutFrame&&this.frame-this.cinematicCutFrame<BattleRoomView.CUT_APART;
            this.cinematicTransition=shown?{from:{...shown},start:this.frame,duration:0,kind,soon,wide:this.cinematicWide!==false,pending:true}:null;
            // The spring and the eye's distance start again from the new shot (a hit can land after this frame's
            // camera was read: the distance kept for the frame was the old shot's, and the eye snapped a frame later).
            this.cinematicTrack=null;this.cinematicEye=shown?{frame:this.frame-1,distance:shown.distance}:null;this.cinematicCutFrame=this.frame;
        }
        /** The eye of a camera state, in room tiles (x, y on the floor, z up). */
        static eyeOf(c){const yaw=c.yaw*Math.PI/180,pitch=(c.pitch||0)*Math.PI/180,d=c.distance||0;return {x:c.x-Math.sin(yaw)*Math.cos(pitch)*d,y:c.y+Math.cos(yaw)*Math.cos(pitch)*d,z:(c.z||0)+Math.sin(pitch)*d};}
        /** How a move begun by `cinematicMove` reaches `target`, its first pose: the frames it takes (0 is a cut) and its curve. */
        cinematicArrive(transition,target){
            const V=BattleRoomView,from=transition.from,a=V.eyeOf(from),b=V.eyeOf(target);
            const travel=Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z),apart=Math.hypot(from.x-target.x,from.y-target.y,(from.z||0)-(target.z||0));
            const arc=Math.abs(((target.yaw-from.yaw)%360+540)%360-180);
            const swoop=least=>Math.round(Math.max(least,Math.min(V.SWOOP_MOST,least+(travel-20)*.4)));
            transition.pending=false;transition.swoop=false;
            if(transition.kind==='out'){transition.duration=swoop(V.SWOOP_OUT);transition.swoop=true;}
            else if(transition.kind==='in'){
                if(transition.wide){transition.duration=swoop(V.SWOOP_IN);transition.swoop=true;}
                else transition.duration=arc<=V.EASE_ARC?Math.round(Math.max(V.CUT_EASE,Math.min(30,V.CUT_EASE+apart*.8))):transition.soon?V.CUT_EASE:0;
            }
            // A new framing within the actor's shot (over the shoulder to a run, a run to its arrival): eased across,
            // longer for a wider turn. Followed by the spring alone, it whipped round at up to five tiles a frame.
            else if(transition.kind==='reframe')transition.duration=Math.round(Math.max(V.CUT_EASE,Math.min(30,12+arc*.12+apart*.5)));
            else transition.duration=transition.soon||(apart<V.JUMP_REACH&&arc<V.JUMP_ARC)?V.CUT_EASE:0;
            return transition;
        }
        /** Frames for the move down from the overview and back up to it: the least, and the most for the longest way (as a battle on the map: ReactorFight.Camera.SWOOP_IN). */
        static get SWOOP_IN(){return 22;}
        // The pull back takes longer than the move in: it ran at three tiles a frame over the Reactor room (2026-12-11).
        static get SWOOP_OUT(){return 36;}
        static get SWOOP_MOST(){return 48;}
        /** Between two close shots: a turn up to this many degrees is eased across, a wider one is a cut. */
        static get EASE_ARC(){return 100;}
        /** A cut to a shot this near the one shown (tiles between what they look at, degrees between where they stand) is an ease instead. */
        static get JUMP_REACH(){return 4;}
        static get JUMP_ARC(){return 60;}
        /** Frames a shot is held before another cut may follow it; a nearer one eases over `CUT_EASE` frames. */
        static get CUT_APART(){return 20;}
        static get CUT_EASE(){return 14;}
        /** Frames the last shot of an action stays up after the action ends, before the cut back to the overview. */
        static get CUT_LINGER(){return 24;}
        /**
         * Where the action is this frame, told by the running sequence: points
         * in room tiles with a weight (a projectile in flight counts double, so
         * the camera rides with it while its target stays in frame) and, for a
         * battler, its room key so its height sizes the shot. The report holds
         * for a few frames; without one the shot falls back to user/targets.
         */
        setCinematicFocus(points,{yawOffset,kind,whole,hold=3}={}){
            const shot=this.cinematicShot;if(!shot)return;
            const clean=(points||[]).filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)).map(p=>({x:p.x,y:p.y,z:p.z||0,weight:p.weight>0?p.weight:1,key:p.key,height:p.height}));
            // An actor that has run at its target keeps the run's side-on two-shot until the hit (see cinematicCamera).
            if(kind==='run')shot.ran=true;
            // `whole`: the shot holds every point however far apart (a two-shot of the actor and its target); else it widens only so far.
            shot.focus=clean.length?{points:clean,yawOffset,kind,phase:shot.phase,spanCap:whole?Infinity:undefined,expires:this.frame+hold}:null;
        }
        /** The farthest the eye can stand back along a shot's yaw and pitch before it leaves the room, so a cut never looks in from behind a wall. */
        distanceInsideRoom(c,{props=true}={}){
            const width=this.settings?.width||this.map?.width||0,height=this.settings?.height||this.map?.height||0;if(!(width>2&&height>2))return c.distance;
            const yaw=c.yaw*Math.PI/180,pitch=(c.pitch||0)*Math.PI/180,dx=-Math.sin(yaw)*Math.cos(pitch),dy=Math.cos(yaw)*Math.cos(pitch),dz=Math.sin(pitch);
            let limit=c.distance;
            // And under the ceiling: a cut that climbs above it looks down through the fixtures.
            const ceiling=this.map?.reactor3d?.room?.height||BattleRoomView.EYE_CEILING;if(dz>0)limit=Math.min(limit,Math.max(0,ceiling-.5-(c.z||0))/dz);
            if(dx<0)limit=Math.min(limit,(c.x-1)/-dx);else if(dx>0)limit=Math.min(limit,(width-2-c.x)/dx);
            if(dy<0)limit=Math.min(limit,(c.y-1)/-dy);else if(dy>0)limit=Math.min(limit,(height-2-c.y)/dy);
            // And in front of the furniture: a ray from what the shot looks at
            // out to where the eye would stand stops at the first prop it meets.
            // The ray is cast every third frame and its answer kept between: the eye moves a fraction of a tile per frame.
            if(!props)return Math.max(3,Math.min(c.distance,limit));
            const cache=this._eyeRayCache;
            if(cache){
                const dFrame=this.frame-cache.frame;
                const still=Math.abs(cache.x-c.x)<.05&&Math.abs(cache.y-c.y)<.05&&Math.abs(cache.yaw-c.yaw)<.3&&Math.abs((cache.pitch||0)-(c.pitch||0))<.3;
                if((still&&dFrame<30)||(dFrame<6&&Math.abs(cache.x-c.x)<.5&&Math.abs(cache.y-c.y)<.5&&Math.abs(cache.yaw-c.yaw)<3))return Math.max(3,Math.min(c.distance,limit,cache.limit));
            }
            const T=root.THREE;if(T&&limit>3&&this.scene){
                // The furniture as boxes, measured once per shot: the map's own objects, props and events, never the cast or what it holds or throws. A box the look-at point sits inside cannot say where its far side is and is left to the wall clamp.
                // A box is only the first test: the ray is then cast at the shapes inside it. A tree's box is ten tiles
                // across and mostly air, and on a forest map the boxes alone pulled the eye in to its least, three tiles,
                // in a third of the close shots: a hit shot of the Psychronic filled the picture with its chest (troop 9
                // on Open Road: Forest, 2026-12-13). A box the look-at point stands inside (under a tree's crown) is
                // tested the same way; the box alone could not say where its far side was.
                const boxes=this.eyeBlockers();
                if(boxes.length){
                    const direction=(this._eyeDir||(this._eyeDir=new T.Vector3())).set(dx,dz,dy).normalize();
                    const origin=(this._eyeOrig||(this._eyeOrig=new T.Vector3())).set(c.x+.5,c.z||0,c.y+.5);
                    const ray=this._eyeRay3||(this._eyeRay3=new T.Ray());ray.set(origin,direction);
                    const point=this._eyePt||(this._eyePt=new T.Vector3());
                    const caster=this._eyeCaster||(this._eyeCaster=new T.Raycaster());caster.set(origin,direction);caster.near=0;
                    // Collect intersecting boxes sorted nearest-first so closer hits narrow `limit` and skip far trees.
                    const cands=this._eyeCands||(this._eyeCands=[]);cands.length=0;
                    for(let bi=0;bi<boxes.length;bi++){
                        const box=boxes[bi],inside=box.containsPoint(origin);
                        if(!inside&&!ray.intersectBox(box,point))continue;
                        const dist=inside?0:point.distanceTo(origin);
                        if(!inside&&dist-.6>=limit)continue;
                        cands.push({box,inside,dist});
                    }
                    if(cands.length>1)cands.sort((a,b)=>a.dist-b.dist);
                    const GD=root.Reactor3D?.GeometryDetail,states=GD&&GD._states;
                    for(let ci=0;ci<cands.length;ci++){
                        const {box,inside,dist}=cands[ci];
                        if(!inside&&dist-.6>=limit)break;
                        if(!box.rrObject){limit=Math.min(limit,inside?limit:Math.max(0,dist-.6));continue;}
                        caster.far=limit+.6;
                        // Raycast against the coarsest GeometryDetail LOD when available (~17x fewer triangles on dense trees/models)
                        // while preserving exact silhouette accuracy well within the 0.6-tile pullback margin.
                        const swapped=states?[]:null;
                        if(swapped&&box.rrObject.traverse)box.rrObject.traverse(node=>{
                            if(!node.isMesh||!node.geometry)return;
                            const st=states.get(node.geometry);
                            if(st&&st.levels&&st.levels.length&&!st.dead){
                                const coarse=st.levels[st.levels.length-1];
                                const cg=coarse&&(coarse.compact||coarse.geometry);
                                if(cg&&cg!==node.geometry){swapped.push(node,node.geometry);node.geometry=cg;}
                            }
                        });
                        let hit=null;
                        try{hit=caster.intersectObject(box.rrObject,true).find(h=>BattleRoomView.shownInScene(h.object));}
                        finally{if(swapped)for(let si=0;si<swapped.length;si+=2)swapped[si].geometry=swapped[si+1];}
                        if(hit)limit=Math.min(limit,Math.max(0,hit.distance-.6));
                    }
                    cands.length=0;
                }
            }
            this._eyeRayCache={frame:this.frame,x:c.x,y:c.y,yaw:c.yaw,pitch:c.pitch||0,limit};
            return Math.max(3,Math.min(c.distance,limit));
        }
        static get EYE_CEILING(){return 6;}
        /** The most the eye's distance may change in a frame, as a share of itself, outside a cut (cinematicCamera). */
        static get EYE_RATE(){return .12;}
        /** The most updates one picture moves the room's clock by (SceneManager.MAX_UPDATES). */
        static get CLOCK_MOST(){return 4;}
        /** How many frames behind its goal a cinematic shot follows (a critically damped spring: it starts and stops moving gently). */
        static get CAMERA_FOLLOW(){return 6;}
        /** One frame of that spring: `state.x` follows `target` (arrays), `tau` frames behind (ReactorFight.Camera.damp). */
        static damp(state,target,tau){
            const omega=2/Math.max(.5,tau),k=1/(1+omega+.48*omega*omega+.235*omega*omega*omega);
            for(let i=0;i<target.length;i++){const change=state.x[i]-target[i],temp=state.v[i]+omega*change;state.v[i]=(state.v[i]-omega*temp)*k;state.x[i]=target[i]+(change+temp)*k;}
        }
        /** Whether an object and everything it hangs from are shown (a ray may meet a hidden part). */
        static shownInScene(object){for(let o=object;o;o=o.parent)if(o.visible===false)return false;return true;}
        /** World boxes of everything a cut must not look through, cached for the shot; each knows its object (`rrObject`), whose shapes the eye's ray is cast at. */
        eyeBlockers(){
            const propSig=this.models.size+':'+this.billboards.size;
            if(this._eyeBoxes&&this._eyeBoxesSig===propSig)return this._eyeBoxes;
            const T=root.THREE,skip=new Set();for(const [key,r] of [...this.models,...this.billboards])if(!(key.startsWith('prop:')||key.startsWith('event:'))){if(r.object)skip.add(r.object);if(r.shadow)skip.add(r.shadow);}
            // Nor the shadow casters that stand in for the cast (Reactor3D.Shadows' caster group): battlers too, and
            // measuring their posed shapes held the first close shot 51 ms (troop 9 on Open Road: Forest, 2026-12-13).
            const boxes=[];const add=o=>{if(!o||skip.has(o)||o.visible===false||o.isLight||o.isCamera||o.userData?.rrCasterGroup)return;const box=new T.Box3().setFromObject(o);if(!box.isEmpty()){box.rrObject=o;boxes.push(box);}};
            // (Nor the maps past the borders and the tunnels' ends, where the camera does not go.)
            for(const o of this.scene?.children||[]){if(o.userData?.rrCasterGroup||/^(neighbor:|opening-world:|custom-openings$)/.test(o.name||''))continue;if(o.isGroup&&o.children.length>4&&!this.models.has(o.name)){for(const child of o.children)add(child);}else add(o);}
            this._eyeBoxes=boxes;this._eyeBoxesSig=propSig;return boxes;
        }
        /**
         * Degrees a carved part must turn about its up axis to point at a
         * room position. The part's rest forward is the line from its pivot
         * to the pivot of the part nested inside it (a turret's gun), else
         * the model's own forward; both are taken from the live object, so
         * the answer holds whatever way the battler faces or the file leans.
         */
        aimTurn(key,partName,at){return BattleRoomView.aimTurnOf(this.models.get(key),partName,at);}
        /** The turn, in degrees about its up axis, that points a model's part at a place (tiles); a map unit's model is measured the same way (reactor_fight_stage.js). */
        static aimTurnOf(record,partName,at){
            const T=root.THREE;if(!record?.object||!record.binding||!at)return 0;
            const wanted=String(partName).toLowerCase(),entries=record.binding.meshes.filter(e=>e.parts.some(p=>String(p.name).toLowerCase()===wanted));if(!entries.length)return 0;
            const pivotOf=name=>{for(const e of record.binding.meshes){const i=e.parts.findIndex(p=>String(p.name).toLowerCase()===name);if(i>=0&&e.parts[i].pivot)return {pivot:e.parts[i].pivot,entry:e};}return null;};
            const own=pivotOf(wanted);if(!own)return 0;
            // The nested part: listed before this one on a mesh they share.
            let child=null;for(const e of entries){const i=e.parts.findIndex(p=>String(p.name).toLowerCase()===wanted);if(i>0){child=pivotOf(String(e.parts[i-1].name).toLowerCase());if(child)break;}}
            // Pivots and the rest forward live in the model's frame (the pose frame the rules turn in), so the model root carries them into the room.
            const frame=record.binding.root||record.object;frame.updateMatrixWorld(true);
            const local=child?new T.Vector3().fromArray(child.pivot).sub(new T.Vector3().fromArray(own.pivot)):new T.Vector3(0,0,1);
            if(local.lengthSq()<1e-8)local.set(0,0,1);
            const q=frame.getWorldQuaternion(new T.Quaternion());
            const forward=local.clone().applyQuaternion(q);forward.y=0;
            const pivotWorld=new T.Vector3().fromArray(own.pivot).applyMatrix4(frame.matrixWorld);
            const desired=new T.Vector3(at.x+.5-pivotWorld.x,0,at.y+.5-pivotWorld.z);
            if(forward.lengthSq()<1e-8||desired.lengthSq()<1e-8)return 0;
            forward.normalize();desired.normalize();
            return Math.atan2(forward.z*desired.x-forward.x*desired.z,forward.x*desired.x+forward.z*desired.z)*180/Math.PI;
        }
        /**
         * A hit knocks a model back along the line from whoever hit it, then
         * it springs forward past home and settles: the offset in tiles for a
         * frame of the recoil, or null once it is over. Big models move less.
         */
        static recoilOffset(t, size=2) {
            if(t<0||t>=18)return null;
            const d=.4*Math.min(1,3/Math.max(1,size));
            if(t<6)return d*Math.sin(t/6*Math.PI/2);
            const s=(t-6)/12;return d*(1-s)*Math.cos(s*Math.PI/2)-.12*Math.sin(s*Math.PI)*d/.4;
        }
        /** Starts a hit recoil on a battler, away from a point in room tiles (the attacker), else straight back from its facing. */
        startRecoil(key, from) {
            const record=this.models.get(key)||this.billboards.get(key);if(!record?.position)return;
            const p=record.position;let dx=p.x-(from?.x??p.x),dy=p.y-(from?.y??p.y);
            if(Math.hypot(dx,dy)<1e-3){const f=(p.facing||0)*Math.PI/180;dx=-Math.sin(f);dy=-Math.cos(f);}
            const n=Math.hypot(dx,dy)||1;record.recoil={start:this.frame,dx:dx/n,dy:dy/n};
        }
        applyRecoil(record) {
            const r=record.recoil;if(!r||!record.object)return;
            const offset=BattleRoomView.recoilOffset(this.frame-r.start,record.spec?.size||record.height||2);
            if(offset===null){record.recoil=null;return;}
            record.object.position.x+=r.dx*offset;record.object.position.z+=r.dy*offset;record.object.updateMatrixWorld(true);
        }
        /** How tall a battler's model stands in the room, in tiles (a tank's size is its length, not its height). */
        modelHeight(key){const r=this.models.get(key)||this.billboards.get(key);if(!r)return 2;if(r.billboard)return r.height||2;const e=r.extent;return e&&r.scale?Math.max(.5,e.y*r.scale*(r.position?.scale||1)*(r.position?.scaleY||1)):this.focusHeight(r);}
        focusHeight(record){return record?.spec?(record.spec.size||2)*(record.spec.scale||1)*(record.position?.scale||1)*(record.position?.scaleY||1):record?.height||2;}
        /**
         * What a shot of a battler has to hold: how tall it stands and how much floor it covers, in tiles, from the
         * model as it is posed. (Its size in the database is its longest side: a tank's length, which framed a tank
         * as though it were as tall as it is long, from under the ceiling.)
         */
        focusSize(record){
            const fallback={height:record?this.focusHeight(record):2,width:1};
            if(!record?.object||!root.THREE)return fallback;
            const box=this.boxOf(record);if(box.isEmpty())return fallback;
            return {height:Math.max(.5,box.max.y-Math.max(0,box.min.y)),width:Math.max(box.max.x-box.min.x,box.max.z-box.min.z)};
        }
        cinematicImpact(){
            const shot=this.cinematicShot;if(!shot)return;
            if(shot.phase==='impact'){
                // A later hit of the same action: the shot stays as it is, or comes back if it had been let go.
                if(shot.released){shot.released=false;this.cinematicMove('cut');shot.start=this.frame;}
                shot.hit=this.frame;return;
            }
            // A hit that lands while the camera is still coming down to the actor, or moments after, waits for the
            // actor's shot to have been seen: that shot holds the target too, so the hit is seen landing in it, and the
            // cut to the hit follows (cinematicCamera). Taken at once, it was an ease of 14 frames across the room, a
            // whip pan at nearly four tiles a frame (Suppressing Fire, its first hit 14 frames in).
            if(this.cinematicSettling()){if(shot.pendingImpact===undefined)shot.pendingImpact=this.frame;return;}
            this.cinematicMove('cut');
            shot.phase='impact';shot.start=shot.hit=this.frame;
        }
        /** Whether the actor's shot is still arriving, or has been up less than `ACTOR_LEAST` frames since its move began. */
        cinematicSettling(){return !!this.cinematicTransition||this.cinematicCutFrame!==undefined&&this.frame-this.cinematicCutFrame<BattleRoomView.ACTOR_LEAST;}
        /** Frames the actor's shot is up (its move in included) before a hit may cut away from it. */
        static get ACTOR_LEAST(){return 30;}
        /** A target died of this action's hit: the hit shot closes in on it (the battle slows meanwhile: ReactorBattlePresentation.slowMotion). */
        cinematicKill(){const shot=this.cinematicShot;if(shot&&shot.kill===undefined)shot.kill=this.frame;}
        /** How much nearer the hit shot stands on a kill, as a share of its distance. */
        static get KILL_PUSH(){return .16;}
        /**
         * The actor's shot before the hit, over its shoulder: the eye behind the actor and off to one side, at about
         * its head, looking at who it aims at, so the actor stands large at one edge of the picture and its target
         * down the line (owner, 2026-11-13: as XCOM frames a shot). It drifts a little further out as it holds.
         * Null where that cannot be: nobody else to aim at, the target right against the actor, or no room behind
         * the actor on either side (a wall, a prop); the shot of the actor alone is used then, as before.
         */
        overShoulder(base,shot,user,age){
            if(shot.over===false||!user?.position)return null;
            const targets=shot.targets.map(key=>this.models.get(key)||this.billboards.get(key)).filter(r=>r?.position&&r!==user&&r.object?.visible!==false);
            if(!targets.length)return null;
            const u=user.position,n=targets.length,tx=targets.reduce((a,r)=>a+r.position.x,0)/n,ty=targets.reduce((a,r)=>a+r.position.y,0)/n,tz=targets.reduce((a,r)=>a+(r.position.z||0),0)/n;
            let dx=tx-u.x,dy=ty-u.y;const far=Math.hypot(dx,dy);
            if(far<BattleRoomView.OVER_LEAST){shot.over=false;return null;}
            dx/=far;dy/=far;
            const size=this.focusSize(user),tall=Math.max(...targets.map(r=>this.focusSize(r).height));
            const back=Math.max(size.height*.9,size.width*.8)+.6,aside=Math.max(size.height*.4,size.width*.55)+.35*(1-Math.exp(-age/120)),up=size.height*.92;
            const look={x:tx,y:ty,z:tz+tall*.5};
            for(const side of shot.overSide!==undefined?[shot.overSide]:[1,-1]){
                const vx=u.x-dx*back-dy*side*aside-look.x,vy=u.y-dy*back+dx*side*aside-look.y,vz=(u.z||0)+up-look.z,d=Math.hypot(vx,vy,vz);
                const state={...base,mode:'fixed',x:look.x,y:look.y,z:look.z,yaw:Math.atan2(-vx,vy)*180/Math.PI,pitch:Math.max(-10,Math.asin(Math.max(-1,Math.min(1,vz/d)))*180/Math.PI),distance:d};
                if(this.distanceInsideRoom(state)>=d-.05){shot.overSide=side;shot.overLast={state,x:u.x,y:u.y};return state;}
            }
            // The shot has stood and its drift now meets a wall or a prop: it stays where it last stood (the actor
            // still where it was). Dropped, the camera swung to another shot mid-wind-up (the tank, 2026-12-11).
            const last=shot.overLast;if(last&&Math.hypot(last.x-u.x,last.y-u.y)<1)return {...last.state};
            shot.over=false;return null;
        }
        /** The least height a close shot shows, as a share of its tallest subject's height. */
        static get HEADROOM(){return 1.45;}
        /** An eye pushed in to less than this share of its shot's distance looks for another side first. */
        static get CLOSE_SHARE(){return .75;}
        /** Tiles between an actor and who it aims at under which the shot is of the actor alone. */
        static get OVER_LEAST(){return 1.5;}
        /** Frames the hit shot stays after the last hit landed; the rest of the action (the walk home) is watched from the overview. */
        static get HIT_HOLD(){return 75;}
        endCinematicAction(){
            if(!this.cinematicShot)return;
            // The shot the action ended on stays a moment, then the cut back to the overview; an action that follows at once goes straight to its own shot.
            // An action that ends while the camera is still moving to its shot (a short one) holds the shot the move was
            // going to, and the move runs on into it: stopped where it was, the camera halted mid-move.
            const moving=this.cinematicTransition&&!this.cinematicWide&&this.cinematicGoal?.frame>=this.frame-1;
            const last=this.cinematicEnabled()?(moving?{...this.cinematicGoal.state}:this.cameraState()):null;
            // (An action that ended on the overview, its hit shot let go, has nothing to hold: the pull back goes on.)
            const wide=this.cinematicWide!==false;
            this.cinematicLinger=last&&!wide?{target:last,until:this.frame+BattleRoomView.CUT_LINGER}:null;
            if(!wide&&!moving)this.cinematicTransition=null;
            this.cinematicShot=null;this.cinematicTrack=null;
        }
        cinematicBlend(target){
            const transition=this.cinematicTransition;if(!transition)return target;
            if(transition.pending)this.cinematicArrive(transition,target);
            if(!(transition.duration>0)){this.cinematicTransition=null;return target;}
            const t=Math.max(0,Math.min(1,(this.frame-transition.start)/transition.duration));
            if(t===1){this.cinematicTransition=null;return target;}
            // A swoop is at rest at both ends, in speed and in acceleration, and the eye's distance goes by ratio: the
            // camera leaves the overview slowly and lands slowly. An ease between two close shots is the plain curve.
            const ease=transition.swoop?t*t*t*(t*(t*6-15)+10):t*t*(3-2*t),from=transition.from,result={...target};transition.ease=ease;
            for(const key of ['x','y','z','pitch','fov'])result[key]=from[key]+(target[key]-from[key])*ease;
            result.distance=transition.swoop&&from.distance>0&&target.distance>0?Math.exp(Math.log(from.distance)+(Math.log(target.distance)-Math.log(from.distance))*ease):from.distance+(target.distance-from.distance)*ease;
            // Interpolate the short arc across +/-180, never spin around the room.
            const arc=((target.yaw-from.yaw)%360+540)%360-180;
            result.yaw=from.yaw+arc*ease;
            return result;
        }
        cinematicCamera(base){
            if(!this.cinematicEnabled()){this.cinematicTransition=null;this.cinematicLinger=null;return base;}
            const shot=this.cinematicShot;
            if(!shot){
                const linger=this.cinematicLinger;
                if(linger){
                    if(this.frame<linger.until&&this.frame>=linger.until-BattleRoomView.CUT_LINGER){this.cinematicWide=false;return this.cinematicTransition?this.cinematicEyeHeld(this.cinematicBlend({...linger.target})):{...linger.target};}
                    // The last shot has stayed its moment: the camera pulls back to the overview, from what is shown.
                    this.cinematicLinger=null;this.cinematicMove('out');
                }
                this.cinematicWide=true;
                return this.cinematicBlend(base);
            }
            // A hit held back while the actor's shot settled: its cut comes now.
            if(shot.pendingImpact!==undefined&&shot.phase!=='impact'&&!this.cinematicSettling()){delete shot.pendingImpact;this.cinematicMove('cut');shot.phase='impact';shot.start=shot.hit=this.frame;}
            const record=key=>this.models.get(key)||this.billboards.get(key),user=record(shot.user);
            // A focus told before the hit is not the hit's: until the sequence tells the new one (a frame or so), the shot
            // is of the targets. Used, the cut at the hit landed on the actor and then slid across the room to the targets.
            const told=shot.focus&&shot.focus.expires>=this.frame&&shot.focus.phase===shot.phase?shot.focus:null;
            // Yaw is where the eye sits: 180-yaw(user→target) is straight behind
            // the user looking at the target, and an offset swings the eye round
            // from there, so every shot sits on the user's side whatever way the
            // room faces. Camera.place puts the eye at (-sin yaw, cos yaw)·d.
            const impact=shot.phase==='impact';
            if(impact&&this.frame-(shot.hit??shot.start)>=BattleRoomView.HIT_HOLD){
                if(!shot.released){shot.released=true;this.cinematicMove('out');}
                this.cinematicWide=true;
                return this.cinematicBlend(base);
            }
            this.cinematicWide=false;
            let points,sizes,yawOffset=impact?70:45;
            if(told){
                // The sequence said where the action is: a flying projectile
                // and its target, the runner and who it runs at, the hit.
                points=told.points;sizes=told.points.map(p=>p.key?this.focusSize(record(p.key)):{height:p.height||1,width:0});if(told.yawOffset!==undefined)yawOffset=told.yawOffset;
            }else{
                const targets=shot.targets.map(record).filter(r=>r?.position&&r.object?.visible!==false),focus=impact&&targets.length?targets:[user];
                if(!focus[0]?.position){this.cinematicWide=true;return this.cinematicBlend(base);}
                // Frame the whole affected group for area attacks; repeated hits
                // don't flick through a different camera once per resolver call.
                points=focus.map(r=>r.position);sizes=focus.map(r=>this.focusSize(r));
            }
            const weight=points.reduce((n,p)=>n+(p.weight||1),0),x=points.reduce((n,p)=>n+p.x*(p.weight||1),0)/weight,y=points.reduce((n,p)=>n+p.y*(p.weight||1),0)/weight;
            // A told shot rides with the action: it widens only so far for a far
            // target, which enters the frame as the shot nears it.
            const span=Math.min(told?told.spanCap??4:Infinity,Math.max(0,...points.map(p=>Math.hypot(p.x-x,p.y-y)*2)));
            const height=Math.max(2,...sizes.map(size=>size.height));
            // What the shot holds side to side: the spread of its subjects and the floor the widest covers (a tank's length).
            const aspect=Math.max(.4,this.width/this.height),across=span+Math.max(0,...sizes.map(size=>size.width))*.85;
            const age=Math.max(0,this.frame-shot.start);
            // The hit is seen nearer than the wind-up, from lower, and the shot creeps in while it holds.
            const fill=impact?1.15*(1-.1*(1-Math.exp(-age/45))):1.3;
            // A hit that kills is pushed in on, as the battle slows.
            const push=impact&&shot.kill!==undefined?1-BattleRoomView.KILL_PUSH*(1-Math.exp(-Math.max(0,this.frame-shot.kill)/8)):1;
            // However close the shot comes, its tallest subject fits with room above and below (HEADROOM): a hit on the
            // Psychronic, four tiles tall, filled the picture with its chest and, looked down on, lost its head (troop
            // 9 on Open Road: Forest, 2026-12-13). A battler of three tiles or less is framed as before.
            const distance=Math.max(told?6:5,Math.max(height+Math.min(span,across)/Math.min(1,aspect),across/aspect)/(2*Math.tan(base.fov*Math.PI/360))*fill,height*BattleRoomView.HEADROOM/(2*Math.tan(base.fov*Math.PI/360)))*push;
            // A restrained orbit keeps both shots on the same side of the action.
            // Bound the sweep so a long-running action cannot circle the room.
            const sweep=18*(1-Math.exp(-age/120));
            let target={...base,mode:'fixed',x,y,z:points.reduce((n,p)=>n+(p.z||0)*(p.weight||1),0)/weight+height*.5,yaw:180-shot.yaw+yawOffset+sweep,pitch:impact?15:20,distance};
            // Before the hit, with someone to aim at: over the actor's shoulder, the target down the line. It holds
            // while a shot is fired and flies: the shot crosses the picture toward a target already in it. (Until
            // 2026-12-11 a told focus replaced it from the action's second frame, and the camera chased each
            // shot from the gun at a tile a frame, then turned back to the shooter as it landed, then cut to the
            // target three frames later.) A runner is framed side-on by its told focus, and an actor that ran in
            // keeps that two-shot until the hit: a turn to its back would swing the camera round half the room.
            const over=!impact&&!shot.ran&&told?.kind!=='run'?this.overShoulder(base,shot,user,age):null;
            const framing=over?'over':told?.kind||'plain';
            // (Also while the move in is under way, from the picture it has reached: left to that move, the change of
            // goal moved the picture by the share of the change the move had covered, in one frame. Not in the first
            // third of a swoop down from the overview: it has covered little, and the swoop carries on.)
            if(!impact&&shot.framing!==undefined&&shot.framing!==framing&&!(shot.framing==='flight'||framing==='flight'||shot.framing==='barrage'||framing==='barrage')&&this.cinematicTransition?.kind!=='reframe'&&!(this.cinematicTransition?.swoop&&!(this.cinematicTransition.ease>=.35))&&!(this.cinematicTransition&&this.frame-this.cinematicTransition.start<=3))this.cinematicMove('reframe');
            shot.framing=framing;
            const wanted=target.distance;if(over)target=over;else target.distance=this.distanceInsideRoom(target);
            // A wall behind a big subject (the tank against the west wall) can leave the eye inside it: try the other side of the line, then the far side.
            const radius=height*.55;
            if(over){/* placed whole, its eye inside the room */}
            else if(shot.side!==undefined&&shot.sidePhase===shot.phase){const kept={...target,yaw:180-shot.yaw+shot.side+sweep,distance:wanted};kept.distance=this.distanceInsideRoom(kept);target=kept;}
            // A two-shot of the actor and its target that the room is too small to hold side-on (the eye cannot stand far
            // enough back) looks along the line instead: from behind the actor, or from behind the target back at it.
            // So does a shot of a subject (the hit, or the actor alone) whose eye a tree, a prop or a wall pushes in well
            // short of where it would stand: from another side it is seen whole, where from this one the picture was its
            // chest. Not a two-shot that rides with the action (a run): swung to another side as it ran, the camera
            // jolted across the room (the Reactor room, 2026-12-13).
            else if(target.distance<radius||told&&told.spanCap===Infinity&&span>6&&target.distance<wanted*.75||!(told&&told.spanCap===Infinity)&&target.distance<wanted*BattleRoomView.CLOSE_SHARE){
                const enough=Math.max(radius,told&&told.spanCap===Infinity?wanted*.9:wanted*BattleRoomView.CLOSE_SHARE);
                for(const alt of [-yawOffset,180+yawOffset,180-yawOffset,0,180]){const other={...target,yaw:180-shot.yaw+alt+sweep,distance:wanted};other.distance=this.distanceInsideRoom(other);if(other.distance>target.distance){target=other;shot.side=alt;shot.sidePhase=shot.phase;}if(target.distance>=enough)break;}
            }
            {
                // The shot follows where it should be on a spring, one step per frame
                // however often the camera is read: a focus that moves (a shot
                // crossing the room), a clamp that changes as the eye nears a
                // wall, a swing to the other side, all start and stop gently instead of jumping.
                const track=this.cinematicTrack;
                if(track&&track.frame===this.frame)target=track.target;
                else{
                    if(track){
                        const state=track.state,arc=((target.yaw-state.x[4])%360+540)%360-180;
                        // One step of the spring for each frame of the room's clock since the last.
                        for(let step=Math.max(1,Math.min(BattleRoomView.CLOCK_MOST,this.frame-track.frame));step>0;step--)BattleRoomView.damp(state,[target.x,target.y,target.z,target.distance,state.x[4]+arc],BattleRoomView.CAMERA_FOLLOW);
                        target={...target,x:state.x[0],y:state.x[1],z:state.x[2],distance:state.x[3],yaw:state.x[4]};
                        this.cinematicTrack={frame:this.frame,target,state};
                    }
                    else this.cinematicTrack={frame:this.frame,target,state:{x:[target.x,target.y,target.z,target.distance,target.yaw],v:[0,0,0,0,0]}};
                }
            }
            // The ease in from the saved overview passes through the blend too, so it cannot carry the eye through the ceiling on its way down.
            this.cinematicGoal={frame:this.frame,state:{...target}};
            return this.cinematicEyeHeld(this.cinematicBlend(target));
        }
        /** The shown pose with the eye's distance held in the room, the same way for a shot and for the hold after it. */
        cinematicEyeHeld(blended){
            // The eye is held inside the walls and under the ceiling, and in front of the furniture:
            // - holding still or following the action, the furniture is met before the spring (cinematicCamera), which eases the
            //   eye in front of a prop; here only the walls and ceiling, which change smoothly as the shot turns (the
            //   furniture met here as well moved the eye up to ten tiles in a frame as a prop entered the line of sight);
            // - while a move carries the eye from one shot to the next, its path is held in front of the furniture too
            //   (it passed through the reactor's machinery), and the distance that allows changes by at most EYE_RATE
            //   of itself a frame; coming down from the saved overview, which stands outside the room, the hold eases
            //   in with the swoop (at once, it moved the eye twelve tiles in the swoop's first frame). A cut takes its
            //   distance at once.
            const move=this.cinematicTransition,kept=this.cinematicEye;
            if(kept&&kept.frame===this.frame){blended.distance=kept.distance;return blended;}
            let limit=this.distanceInsideRoom(blended,{props:!!move});
            if(move?.swoop&&move.kind==='in'&&move.ease<1)limit=blended.distance+(Math.min(blended.distance,limit)-blended.distance)*Math.min(1,move.ease*2.5);
            let eye=Math.min(blended.distance,limit);
            // (A cut's own frame takes its distance at once: its duration is 0, so no move is left by now.)
            const cut=this.cinematicCutFrame===this.frame&&!move;
            if(kept&&!cut&&this.frame>kept.frame&&this.frame-kept.frame<=BattleRoomView.CLOCK_MOST){const rate=BattleRoomView.EYE_RATE*(this.frame-kept.frame);eye=Math.max(kept.distance*(1-rate),Math.min(kept.distance*(1+rate),eye));}
            this.cinematicEye={frame:this.frame,distance:eye};
            blended.distance=eye;
            return blended;
        }
        cameraState() {
            const c=this.restingCameraState();
            // What is shown this frame, for the next move to start from (the first reading of a frame: later ones are the same).
            const shown=this.cinematicCamera(c);
            if(this.cinematicEnabled())this.cinematicShown=shown;else{this.cinematicShown=null;this.cinematicWide=true;}
            return shown;
        }
        /**
         * Where a place is on the screen in the battle's resting picture: on Cinematic Cuts, the overview the camera comes
         * back to, not the shot shown now. What stands by a battler for the player to use, the actor's command window,
         * is placed by it: placed by the moving camera, the window flew across the screen with each swoop and stuck to
         * its edges (troop 9, 2026-12-13: from x 1011 to the right edge and the top in 20 frames). Otherwise `project`.
         */
        projectAtRest(position){
            if(!this.cinematicEnabled()||!root.THREE||!this.camera?.isPerspectiveCamera)return this.project(position);
            const c=this.restingCameraState(),camera=this._restCamera||(this._restCamera=this.camera.clone());
            camera.fov=c.fov;camera.aspect=this.camera.aspect;camera.near=this.camera.near;camera.far=this.camera.far;camera.updateProjectionMatrix();
            root.Reactor3D.aimCamera(camera,{x:c.x,y:c.z||0,z:c.y},{yaw:c.yaw,pitch:c.pitch,distance:c.distance});camera.updateMatrixWorld(true);
            const p=new root.THREE.Vector3(position.x+.5,position.z||0,position.y+.5).project(camera);
            return {x:(p.x+1)*this.width/2,y:(1-p.y)*this.height/2,visible:p.z>=-1&&p.z<=1};
        }
        /** The camera as set for the battle, before a cinematic shot takes it (cameraState). */
        restingCameraState() {
            const Camera=root.Reactor3D.Camera,stored=this.settings.camera;
            const inherited=this.settings.cameraSource==='map';
            const normal=Camera.normalizeState(inherited?this.map.reactor3d?.camera:stored.mode==='cinematic'?{...stored,mode:'fixed'}:stored),defaults=Camera.MODES[normal.mode];
            const c={...stored,mode:normal.mode,pitch:normal.pitch??defaults.pitch,yaw:normal.yaw??defaults.yaw,fov:normal.fov??defaults.fov};
            c.distance=normal.distance??defaults.distance??((this.assets.screenHeight||624)/(2*(this.assets.tileSize||48)*Math.tan(c.fov*Math.PI/360)));
            if(this.camera.isOrthographicCamera&&inherited)c.distance=normal.distance??(this.assets.screenHeight||624)/(this.assets.tileSize||48);
            if(['thirdPerson','firstPerson'].includes(c.mode)){
                const anchor=this.models.get('actor:0')?.position||this.billboards.get('actor:0')?.position||this.models.get('cast:actors:0')?.position||this.billboards.get('cast:actors:0')?.position||this.settings.actors?.[0]||root.ReactorBattleData?.position(this.settings,'actors',0)||stored;
                c.x=anchor.x;c.y=anchor.y;c.z=(anchor.z||0)+(defaults.lift||0);c.yaw+=(anchor.facing||0);
            }
            return c;
        }
        aim() {
            // Placed by its owner instead (the editor's preview of a Change 3D Camera command places it as the game would).
            if(this.cameraOverride){this.cameraOverride(this.camera);this.camera.updateMatrixWorld(true);return;}
            const c=this.followCamera(this.cameraState());this.effectiveCamera=c;
            if (this.camera.isOrthographicCamera) {
                const span=Math.max(1,c.distance||24),aspect=this.width/this.height;
                Object.assign(this.camera,{left:-span*aspect/2,right:span*aspect/2,top:span/2,bottom:-span/2});this.camera.updateProjectionMatrix();
            }else if(this.camera.fov!==c.fov){this.camera.fov=c.fov;this.camera.updateProjectionMatrix();}
            if(c.mode==='firstPerson'){
                const yaw=c.yaw*Math.PI/180,pitch=c.pitch*Math.PI/180;
                this.camera.position.set(c.x+.5,c.z||0,c.y+.5);this.camera.lookAt(c.x+.5+Math.sin(yaw)*Math.cos(pitch),(c.z||0)-Math.sin(pitch),c.y+.5+Math.cos(yaw)*Math.cos(pitch));
            }else root.Reactor3D.aimCamera(this.camera,{x:c.x,y:c.z||0,z:c.y},{yaw:c.yaw,pitch:this.camera.isOrthographicCamera?89.99:c.pitch,distance:c.distance});
            this.camera.updateMatrixWorld(true);
        }
        followCamera(target) {
            const previous=this.effectiveCamera;
            // Marker picking must use a stationary camera throughout a drag.
            // Following the dragged marker changes the ray and feeds movement back into itself.
            if (this.cameraFollowFrozen && previous) return {...previous};
            if (!this.cameraFollowResume || target.mode!=='thirdPerson' || previous?.mode!==target.mode) {
                this.cameraFollowResume=false;
                return target;
            }
            const next={...target};
            for (const key of ['x','y','z']) {
                const delta=target[key]-previous[key];
                next[key]=Math.abs(delta)<.001?target[key]:previous[key]+delta*.18;
            }
            const arc=((target.yaw-previous.yaw+540)%360+360)%360-180;
            next.yaw=Math.abs(arc)<.05?target.yaw:previous.yaw+arc*.18;
            if (['x','y','z','yaw'].every(key=>next[key]===target[key])) this.cameraFollowResume=false;
            return next;
        }
        project(position) {
            const p=new root.THREE.Vector3(position.x+.5,position.z||0,position.y+.5).project(this.camera);
            return {x:(p.x+1)*this.width/2,y:(1-p.y)*this.height/2,visible:p.z>=-1&&p.z<=1};
        }
        /**
         * A battler's box in the room. A skinned model's is measured from the pose it stands in, a few times a second, and
         * carried with the model between: its rest geometry lies wherever its file left it (a point at the feet for a rig
         * scaled by its armature), which put a target cursor and a window that follows the actor at the feet.
         */
        boxOf(record) {
            const T=root.THREE,R=root.Reactor3D,object=record.object;
            if(!R?.measureSkinnedBox)return new T.Box3().setFromObject(object);
            let kept=record.poseBox;
            if(record._boxPhase===undefined)record._boxPhase=(this._boxPhaseSeed=((this._boxPhaseSeed||0)+3)%20);
            const due=!kept||this.frame<kept.frame||(this.frame-kept.frame>=20&&((this.frame+record._boxPhase)%20===0||this.frame-kept.frame>=40));
            if(due){
                let skinned=false,bones=null;
                object.traverse(node=>{if(node.isSkinnedMesh){skinned=true;if(!bones&&node.skeleton?.bones?.length)bones=node.skeleton.bones;}});
                let posed=null;
                if(skinned&&bones&&bones.length){
                    // Fast bone-world AABB avoids CPU-skinning 2,000 vertices per SkinnedMesh (up to 76k verts across a 7-actor party).
                    const bBox=this._scratchBoneBox||(this._scratchBoneBox=new T.Box3());
                    const bPt=this._scratchBonePt||(this._scratchBonePt=new T.Vector3());
                    bBox.makeEmpty();
                    for(let i=0;i<bones.length;i++){const e=bones[i].matrixWorld?.elements;if(e){bPt.set(e[12],e[13],e[14]);bBox.expandByPoint(bPt);}}
                    if(!bBox.isEmpty()){const pad=Math.max(0.18,(record.extent?.x||1)*(record.scale||1)*0.18);bBox.expandByScalar(pad);posed=bBox.clone();}
                }
                if(!posed&&skinned)posed=R.measureSkinnedBox(object);
                const inv=this._scratchInvMat||(this._scratchInvMat=new T.Matrix4());
                kept=record.poseBox={frame:this.frame,box:posed&&!posed.isEmpty()?posed.applyMatrix4(inv.copy(object.matrixWorld).invert()):null};
            }
            if(kept.box){const out=this._scratchOutBox||(this._scratchOutBox=new T.Box3());return out.copy(kept.box).applyMatrix4(object.matrixWorld);}
            return new T.Box3().setFromObject(object);
        }
        bounds(key) {
            const record=this.models.get(key)||this.billboards.get(key),object=record?.object,T=root.THREE;if(!object)return null;
            const box=this.boxOf(record);if(box.isEmpty())return null;
            const p=this._scratchProj||(this._scratchProj=new T.Vector3());
            const xs=[box.min.x,box.max.x],ys=[box.min.y,box.max.y],zs=[box.min.z,box.max.z];
            let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
            for(let ix=0;ix<2;ix++)for(let iy=0;iy<2;iy++)for(let iz=0;iz<2;iz++){
                p.set(xs[ix],ys[iy],zs[iz]).project(this.camera);if(p.z< -1||p.z>1)return null;
                const sx=(p.x+1)*this.width/2,sy=(1-p.y)*this.height/2;if(sx<left)left=sx;if(sx>right)right=sx;if(sy<top)top=sy;if(sy>bottom)bottom=sy;
            }
            return {x:left,y:top,width:right-left,height:bottom-top};
        }
        pick(x,y,height=0) {
            const T=root.THREE, ray=new T.Raycaster();ray.setFromCamera(new T.Vector2(x/this.width*2-1,1-y/this.height*2),this.camera);
            const point=ray.ray.intersectPlane(new T.Plane(new T.Vector3(0,1,0),-height),new T.Vector3());
            return point ? {x:point.x-.5,y:point.z-.5,z:0}:null;
        }
        render() {
            if(this.disposed||!this.renderer)return;
            // The room's clock counts the game's updates, not its pictures: a frame of the screen that carried two updates
            // (a machine under 60 pictures a second, a frame that came late) moves it two. It counted pictures, so on such
            // a machine the models' motions, the camera and the dissolves ran slow against the sequences that move the
            // battlers, which count updates (2026-11-13).
            const R=root.Reactor3D;this.frame+=Math.max(1,Math.min(BattleRoomView.CLOCK_MOST,this.owed||1));this.owed=0;this.aim();
            // Flat projection: pictures stack as the flat battle stacks its
            // sprites. Enemies stand in their row order, the lower one in
            // front; actors are added after every enemy and so stand in front
            // of all of them (a position's `layer`, 1 for an actor); a held or
            // thrown thing is above every battler. Depth by distance to a
            // top-down camera had put the taller picture in front instead.
            const flat=this.settings?.projection==='2d';
            const standing=r=>(r.position?.layer||0)*1e5+(r.position?.y||0)*1000;
            for(const [key,r] of this.billboards){r.object.quaternion.copy(this.camera.quaternion);r.object.rotateZ((r.position?.rotateZ||0)*Math.PI/180);
                if(flat){
                    // A held picture drawn "behind" its holder goes just under that battler; every other extra is above all of them.
                    const owner=r.position?.behind&&r.position.ownerKey?this.billboards.get(r.position.ownerKey):null;
                    r.object.renderOrder=String(key).startsWith('extra:')?(owner?standing(owner)-1:1e6+(r.position?.y||0)*1000):standing(r);
                    if(r.object.material.depthTest){r.object.material.depthTest=false;r.object.material.depthWrite=false;}}}
            this.world.setAnimationFrame(Math.floor(this.frame/30));
            for(const r of this.billboards.values())this.applyRecoil(r);
            for(const r of this.models.values())if(r.dissolve)this.updateDissolve(r);
            for(const r of this.models.values())if(r.shadow)this.updateShadow(r);
            for(const r of this.billboards.values())if(r.shadow)this.updateShadow(r);
            const lights=this.roomLights();let lightSeed=1000;
            for(const r of this.models.values())if(r.object){
                if(r.action?.name)BattleRoomView.libraryRule(r,r.action.name);
                const motion=r.action?.name,rule=r.rules.find(rule=>rule.trigger==='action'&&rule.name.toLowerCase()===motion?.toLowerCase());
                const action=r.sequence?.length?this.propAction(r):r.action?{name:rule?.name||motion,frame:r.action.start}:null;
                if(r.binding&&r.rules.length){
                    R.applyModelAnimation(r.binding,r.rules,{frame:r.sequence?.length?r.animationFrame:this.frame,moving:!!r.moving,dashing:motion==='run',distance:0,scale:r.scale,action,seek:!!this.seekAnimations});
                    r.matricesHeld=false;
                    if(R._ensureHolderSkeletons){
                        const skels=R._ensureHolderSkeletons(r,r.object);
                        if(skels&&skels.length)for(let si=0;si<skels.length;si++)skels[si].__rrAnimSeq=(skels[si].__rrAnimSeq|0)+1;
                    }
                }
                if(R.ClosedMouth)R.ClosedMouth.update(r.object);
                this.fireRuleEffects(r,action);
                if(r.recoil){this.applyRecoil(r);r.matricesHeld=false;}else this.applyRecoil(r);
                if(!r.matricesHeld){
                    r.object.updateMatrixWorld(true);
                    if(r.isStaticProp&&!r.recoil&&!r.dissolve)r.matricesHeld=true;
                }
                for(const e of r.effects||[])if(e.type==='light' && this.effectActive(r,e)){
                    const light=R.effectLight(r.object,e);if(light){const baseRad=light.radius,baseInt=light.intensity,animL=R.animateLight(e.light,this.frame,++lightSeed,baseRad,baseInt);Object.assign(light,animL,{id:e.__roomLightId||(e.__roomLightId='fx:'+(++BattleRoomView.lightIds)),priorityIntensity:baseInt});if(animL.radius!==baseRad)light.baseRadius=baseRad;lights.push(light);}
                }
                this.updateMedia(r);
            }
            if(this.mapMedia)this.updateMedia(this.mapMedia);
            const a=this.map.reactor3d?.lighting||{};
            const shadowed=this.claimShadows(),T=root.THREE;
            const lead=this.models.get('actor:0')||this.billboards.get('actor:0');
            const focus=lead?.object?lead.object.getWorldPosition(this._focusVec||(this._focusVec=new T.Vector3())):null;
            const gridFocus={x:focus?focus.x:this.camera.position.x,y:focus?focus.z:this.camera.position.z,groundY:focus?focus.y:0};
            const seen=this.view&&R.LightVolume?[]:null;
            const cast=shadowed?{candidates:[],focus,seen}:(seen?{seen}:null);
            R.packLightUniforms(lights,this.roomAmbient(),this.uniforms,cast);
            if(this.view&&R.LightGrid&&R.LightGrid.update){
                R.LightGrid.update(this.uniforms,gridFocus);
            }
            if(this.view&&R.LightVolume&&seen){
                R.LightVolume.observe(lights,seen,gridFocus);
            }
            if(shadowed)R.Shadows.setCandidates(cast.candidates);
            this.updateEffects();
            for(const update of this.sequenceVisualUpdates||[])update();
            // Hands close on, and let go of, what they hold (Reactor3D.HandGrip), once the held things are placed for this frame.
            R.HandGrip?.update();
            if(this.standing)R.StandingMap.update(this.standing,this.camera);
            if(this.world&&typeof this.world.updateSky==='function')this.world.updateSky(this.camera,this.standing?root.Graphics.frameCount:this.frame);
            if(this.standing)this.scene.updateMatrixWorld();
            else if(this.scene){
                if(!this._staticWorldUpdated){this.scene.updateMatrixWorld();this._staticWorldUpdated=true;}
                else{for(const r of this.models.values())if(r.object&&!r.matricesHeld)r.object.updateMatrixWorld(false);for(const r of this.billboards.values())if(r.object)r.object.updateMatrixWorld(false);for(const r of this.models.values())if(r.shadow)r.shadow.updateMatrixWorld(false);}
                this.scene.matrixWorldAutoUpdate=false;
            }
            if(this.view){
                if(this.view.isWebGPU&&this.view.isWebGPU()){
                    this.capturePace();
                    if(R.DrawBatches)R.DrawBatches.flush(this.renderer);
                    this.drawPaced();
                    return;
                }
                this.runOwedWork();
                // PIXI has drawn since: three forgets what it thought was bound before it draws anything.
                this.renderer.resetState();
                const scale=this.view.upscaled()?this.view.scale():1;
                const shadowOpts=shadowed?{mapData:this.map,lights:this.uniforms,focus}:false;
                // Keep shadows synchronous with packLightUniforms/setCandidates (~0.23 ms in battle) so shadow
                // matrices and atlas tiles never go out of sync and flicker; only spread optional reflection cube faces.
                this.capturePace();
                const wantRefl=!R.Reflections||!R.Reflections._ready||(this.frame%12)===0;
                const spreadRefl=this._battleSpreadReady&&wantRefl&&R.SPREAD_UPDATE_WORK!==false&&this.pacedNow()&&(root.Graphics?.FramePacing?.ratio?.()||1)>=2;
                const cuts=this.ownLevelCuts(true);
                try{
                    if(R.DrawBatches)R.DrawBatches.flush(this.renderer);
                    if(shadowOpts!==false&&this.world.renderShadows)this.world.renderShadows(this.renderer,shadowOpts.mapData||null,shadowOpts);
                    if(R.LightVolume){const prevCull=R.cullCamera;R.cullCamera=this.camera;try{R.LightVolume.frame(this.renderer,this.world,this.map,gridFocus);}finally{R.cullCamera=prevCull;}}
                    if(wantRefl&&!spreadRefl)R.prepareReflections(this.renderer,this.world,this.scene,this.camera,scale,true);
                }finally{this.renderer.setRenderTarget(null);this.view._resetPixi();cuts();}
                this._battleSpreadReady=true;
                if(spreadRefl){
                    this._owedWork=[()=>{
                        const rCuts=this.ownLevelCuts(true);
                        try{R.prepareReflections(this.renderer,this.world,this.scene,this.camera,scale,true);}
                        finally{this.renderer.setRenderTarget(null);this.view._resetPixi();rCuts();}
                    }];
                }
                this.drawPaced();
                return;
            }
            const cuts=this.ownLevelCuts();
            try{
                R.prepareWorldFrame(this.renderer,this.world,this.scene,this.camera,shadowed?{mapData:this.map,lights:this.uniforms,focus}:false);
                R.cacheUniformArrays?.(this.renderer);
                this.renderer.render(this.scene,this.camera);
            }finally{cuts();}
        }
        /**
         * The cuts between stacked maps (Reactor3D.Levels) and the map's cutaway (Reactor3D._cutawayUniforms), which
         * every lit material shares, as this room's own map would have them alone: no openings, no crop, no stale
         * sight-line or roof cutaway from the map the battle was entered from (which otherwise dithered battlers and
         * props out whenever they crossed the map's last camera-to-player line), and a closed room's rock past its
         * walls (Levels.rock). Gives back what puts the shared values back.
         */
        ownLevelCuts(hideQuads=false){
            const R=root.Reactor3D,L=R?.Levels,c=L&&L.cut,cut=R?._cutawayUniforms;
            const hiddenQuads=hideQuads?[]:null;
            if(hiddenQuads)for(const play of this.effectPlays.values())if(play.quad?.mesh?.visible){play.quad.mesh.visible=false;hiddenQuads.push(play.quad.mesh);}
            if(!c&&!cut)return()=>{if(hiddenQuads)for(let i=0;i<hiddenQuads.length;i++)hiddenQuads[i].visible=true;};
            // (Fought in the map's own world, its floors over and under it stand there too, cut as the map cuts them.)
            const saved=c&&!this.standing?{count:c.rrLvlCount.value,over:Float32Array.from(c.rrLvlOver.value),top:c.rrLvlTop.value,room:Float32Array.from(c.rrLvlRoom.value),rock:Float32Array.from(c.rrLvlRock.value)}:null;
            if(saved){
                c.rrLvlCount.value=0;c.rrLvlOver.value[0]=L.NO_CROP??1e9;c.rrLvlTop.value=-1e9;c.rrLvlRoom.value.fill(0);c.rrLvlRock.value.fill(0);
                try{L.rock?.(c,this.map);}catch(error){c.rrLvlRock.value.fill(0);}
            }
            const savedCut=cut?{top:cut.rrCutTop?.value,radius:cut.rrCutRadius?.value,focusCount:cut.rrCutFocusCount?.value,battle:cut.rrCutBattle?.value,openCount:cut.rrOpenCount?.value,openFeet:cut.rrOpenFeet?.value}:null;
            if(cut){
                if(cut.rrCutTop)cut.rrCutTop.value=1e9;
                if(cut.rrCutRadius)cut.rrCutRadius.value=0;
                if(cut.rrCutFocusCount)cut.rrCutFocusCount.value=0;
                if(cut.rrCutBattle)cut.rrCutBattle.value=0;
                if(cut.rrOpenCount)cut.rrOpenCount.value=0;
                if(cut.rrOpenFeet)cut.rrOpenFeet.value=0;
            }
            return()=>{
                if(hiddenQuads)for(let i=0;i<hiddenQuads.length;i++)hiddenQuads[i].visible=true;
                if(c&&saved){c.rrLvlCount.value=saved.count;c.rrLvlOver.value.set(saved.over);c.rrLvlTop.value=saved.top;c.rrLvlRoom.value.set(saved.room);c.rrLvlRock.value.set(saved.rock);}
                if(cut&&savedCut){
                    if(cut.rrCutTop)cut.rrCutTop.value=savedCut.top;
                    if(cut.rrCutRadius)cut.rrCutRadius.value=savedCut.radius;
                    if(cut.rrCutFocusCount)cut.rrCutFocusCount.value=savedCut.focusCount;
                    if(cut.rrCutBattle)cut.rrCutBattle.value=savedCut.battle;
                    if(cut.rrOpenCount)cut.rrOpenCount.value=savedCut.openCount;
                    if(cut.rrOpenFeet)cut.rrOpenFeet.value=savedCut.openFeet;
                }
            };
        }
        /**
         * The room's picture on the game's context, at this refresh's moment. Where the screen refreshes faster than
         * the game updates (`pacedNow`), the camera and everything the room places are drawn between where the update
         * before last left them and where the last did (`Graphics.FramePacing.alphaNow`, as a map's models are), and
         * put back at once: the game's own places, `project` and `bounds` are never the blended ones. Effects, flat
         * shadows' rows, reflections and the pictures over the room move with the updates.
         */
        drawPaced(){
            const gl=this.renderer?.getContext?.();if(gl?.isContextLost?.())return;
            // In slow motion an update is several refreshes long: the picture goes from the update before to the last
            // over all of them, on a screen at the game's own 60 too, so slowed motion is not shown in steps.
            const R=root.Reactor3D,slow=this.slowScale<1,ease=slow&&this.paceList?1:(this.paceEase||0)/BattleRoomView.PACE_EASE;
            let alpha=ease>0?root.Graphics.FramePacing.alphaNow(ease):1;
            if(slow&&ease>0)alpha=Math.min(1,((this.slowSkipped||0)+alpha)*this.slowScale);
            const blended=alpha<1&&this.blendPace(alpha),cuts=this.ownLevelCuts();
            if(this.standing)this.drawOpenings();
            try{this.view.renderGuest(this.scene,this.camera);}finally{cuts();if(blended)this.restorePace();}
            // Counted as a map's picture is: Auto quality judges a battle's frames and its levels act here.
            R.Quality?.worldTick?.(performance.now());
        }
        /** The far side of the map's tunnels and doorways, as the map's own picture has them (Viewport.renderPass). */
        drawOpenings(){
            const O=root.Reactor3D.Openings;if(!O?.prepareViews)return;
            try{this.renderer.resetState?.();O.prepareViews(this.renderer,this.world,this.scene,this.camera);}
            catch(error){if(!this._viewWarned){this._viewWarned=true;console.warn('Reactor3D: the view through an opening could not be drawn.',error);}}
        }
        /** Whether the room is drawn again on a refresh that ran no update (the game's own context, frames not rounded to 60). */
        drawsBetween(){
            const G=root.Graphics,F=G&&G.FramePacing,S=root.SceneManager;
            return !this.disposed&&!!this.view&&!!this.scene&&!!F&&F.enabled!==false&&typeof F.alphaNow==='function'&&!(S&&S.trueSpeed===false);
        }
        /** Work left for spare refreshes between battle updates, flushed if the next update arrives first. */
        runOwedWork(){
            const owed=this._owedWork;this._owedWork=null;
            if(!owed||this.disposed||!this.view)return;
            this.renderer.resetState();
            for(let i=0;i<owed.length;i++)owed[i]();
        }
        /** A refresh with no update: take one owed shadow/reflection piece if queued, then draw at this refresh's moment. */
        renderBetween(){
            if(!this.drawsBetween())return false;
            if(this._owedWork&&this._owedWork.length){
                const job=this._owedWork.shift();
                if(job){this.renderer.resetState();job();}
            }
            this.drawPaced();
            return true;
        }
        /** Whether refreshes come faster than updates, so a picture between two updates has somewhere to go. */
        pacedNow(){const F=root.Graphics?.FramePacing;return this.drawsBetween()&&typeof F.ratio==='function'&&F.ratio()>1+(F.WHOLE||0);}
        /** Updates over which the picture goes from the updates' own moment to the paced one and back (FramePacing.EASE_FRAMES). */
        static get PACE_EASE(){return 30;}
        /** Past these in one update the camera cut (tiles, radians) or a thing was put elsewhere (tiles): drawn where it is. */
        static get PACE_CAMERA_JUMP(){return 3;}
        static get PACE_CAMERA_TURN(){return 1;}
        static get PACE_JUMP(){return 2;}
        /**
         * Once an update, when everything is posed: where the camera and every node of every model and picture stand,
         * beside where they stood an update ago. A thing new this update, or whose parts changed, has no place before.
         */
        capturePace(){
            const E=BattleRoomView.PACE_EASE,paced=this.pacedNow()||(this.slowScale<1&&this.drawsBetween());
            this.paceEase=paced?Math.min(E,(this.paceEase||0)+1):Math.max(0,(this.paceEase||0)-1);
            const stamp=this.paceStamp=(this.paceStamp||0)+1;
            if(!this.paceEase){this.paceList=null;return;}
            const list=this.paceList||(this.paceList=[]);let count=0;
            const take=(holder,object,extra)=>{
                if(!object||!object.position)return;
                let p=holder._pace;if(!p||p.object!==object)p=holder._pace={object,extra:extra||null,nodes:[],prev:new Float64Array(0),live:new Float64Array(0),stamp:0,moved:false,applied:false};
                p.extra=extra||null;
                const nodes=p.nodes;let n=0,same=true;
                const add=node=>{if(nodes[n]!==node){nodes[n]=node;same=false;}n++;};
                object.traverse?object.traverse(add):add(object);if(extra)add(extra);
                if(nodes.length!==n){nodes.length=n;same=false;}
                if(p.live.length<n*10){p.prev=new Float64Array(n*10);p.live=new Float64Array(n*10);same=false;}
                const prev=p.live,live=p.prev;p.prev=prev;p.live=live;
                let moved=false;
                for(let i=0,k=0;i<n;i++,k+=10){
                    const a=nodes[i].position,q=nodes[i].quaternion,s=nodes[i].scale;
                    live[k]=a.x;live[k+1]=a.y;live[k+2]=a.z;live[k+3]=q.x;live[k+4]=q.y;live[k+5]=q.z;live[k+6]=q.w;live[k+7]=s.x;live[k+8]=s.y;live[k+9]=s.z;
                    if(!moved)for(let j=0;j<10;j++)if(live[k+j]!==prev[k+j]){moved=true;break;}
                }
                p.moved=moved&&same&&p.stamp===stamp-1;p.stamp=stamp;
                list[count++]=p;
            };
            for(const r of this.models.values()){if(r.isStaticProp&&r.matricesHeld&&!r.recoil&&!r.dissolve)continue;take(r,r.object,r.shadow);}
            for(const r of this.billboards.values())take(r,r.object,r.shadow);
            list.length=count;
            const c=this.paceCamera||(this.paceCamera={});take(c,this.camera,null);list.length=count-1;
            c.fovPrev=c.fovLive;c.fovLive=Number.isFinite(this.camera.fov)?this.camera.fov:0;
        }
        /** Everything that moved in the last update, put `alpha` of the way from where it stood before it. True when anything was. */
        blendPace(alpha){
            const list=this.paceList;if(!list)return false;
            let any=false;const jump=BattleRoomView.PACE_JUMP;
            for(const p of list){
                if(!p.moved)continue;
                const prev=p.prev,live=p.live,nodes=p.nodes;
                // The thing itself put somewhere else (a swap of places, a return from a throw): drawn where it is.
                if(Math.abs(live[0]-prev[0])>jump||Math.abs(live[1]-prev[1])>jump||Math.abs(live[2]-prev[2])>jump)continue;
                for(let i=0,k=0;i<nodes.length;i++,k+=10){
                    const node=nodes[i];if(node.matrixAutoUpdate===false)continue;
                    let same=true;for(let j=0;j<10;j++)if(live[k+j]!==prev[k+j]){same=false;break;}
                    if(same)continue;
                    BattleRoomView.paceSet(node,prev,live,k,alpha);
                }
                p.object.updateMatrixWorld?.(false);
                if(p.extra)p.extra.updateMatrixWorld?.(false);
                p.applied=true;any=true;
            }
            const c=this.paceCamera?._pace,camera=this.camera;
            if(c&&c.moved||c&&c.stamp===this.paceStamp&&this.paceCamera.fovPrev>0&&this.paceCamera.fovPrev!==this.paceCamera.fovLive){
                const prev=c.prev,live=c.live,dx=live[0]-prev[0],dy=live[1]-prev[1],dz=live[2]-prev[2];
                const dot=Math.abs(prev[3]*live[3]+prev[4]*live[4]+prev[5]*live[5]+prev[6]*live[6]);
                const J=BattleRoomView.PACE_CAMERA_JUMP;
                if(c.moved&&dx*dx+dy*dy+dz*dz<=J*J&&2*Math.acos(Math.min(1,dot))<=BattleRoomView.PACE_CAMERA_TURN){
                    BattleRoomView.paceSet(camera,prev,live,0,alpha);
                    const a=this.paceCamera.fovPrev,b=this.paceCamera.fovLive;
                    if(a>0&&b>0&&a!==b){camera.fov=a+(b-a)*alpha;camera.updateProjectionMatrix();}
                    camera.updateMatrixWorld();c.applied=true;any=true;
                }
            }
            return any;
        }
        static paceSet(node,prev,live,k,alpha){
            node.position.set(prev[k]+(live[k]-prev[k])*alpha,prev[k+1]+(live[k+1]-prev[k+1])*alpha,prev[k+2]+(live[k+2]-prev[k+2])*alpha);
            const sign=prev[k+3]*live[k+3]+prev[k+4]*live[k+4]+prev[k+5]*live[k+5]+prev[k+6]*live[k+6]<0?-1:1;
            const x=prev[k+3]*sign+(live[k+3]-prev[k+3]*sign)*alpha,y=prev[k+4]*sign+(live[k+4]-prev[k+4]*sign)*alpha,z=prev[k+5]*sign+(live[k+5]-prev[k+5]*sign)*alpha,w=prev[k+6]*sign+(live[k+6]-prev[k+6]*sign)*alpha;
            const length=Math.hypot(x,y,z,w)||1;node.quaternion.set(x/length,y/length,z/length,w/length);
            node.scale.set(prev[k+7]+(live[k+7]-prev[k+7])*alpha,prev[k+8]+(live[k+8]-prev[k+8])*alpha,prev[k+9]+(live[k+9]-prev[k+9])*alpha);
            node.matrixWorldNeedsUpdate=true;
        }
        /** After the draw: everything `blendPace` moved, back where the game put it, its matrices with it. */
        restorePace(){
            const put=p=>{
                const live=p.live,nodes=p.nodes;p.applied=false;
                for(let i=0,k=0;i<nodes.length;i++,k+=10){const node=nodes[i];if(node.matrixAutoUpdate===false)continue;
                    node.position.set(live[k],live[k+1],live[k+2]);node.quaternion.set(live[k+3],live[k+4],live[k+5],live[k+6]);node.scale.set(live[k+7],live[k+8],live[k+9]);node.matrixWorldNeedsUpdate=true;}
            };
            for(const p of this.paceList||[])if(p.applied){put(p);p.object.updateMatrixWorld?.(false);if(p.extra)p.extra.updateMatrixWorld?.(false);}
            const c=this.paceCamera?._pace;
            if(c&&c.applied){put(c);const fov=this.paceCamera.fovLive;if(fov>0&&this.camera.fov!==fov){this.camera.fov=fov;this.camera.updateProjectionMatrix();}this.camera.updateMatrixWorld();}
        }
        /** A rule's timed effects (a muzzle flash at the cannon, a sound) fire once each as the action clock passes them. */
        fireRuleEffects(record,action) {
            const R=root.Reactor3D;
            if(!action||!record.binding){record.fxAction=null;return;}
            const stamp=action.name+':'+action.frame;if(record.fxAction!==stamp){record.fxAction=stamp;record.fxT=-1;}
            const now=this.frame-action.frame;
            for(const rule of record.rules){
                if(rule.trigger!=='action'||!rule.effects?.length||String(rule.name).toLowerCase()!==String(action.name).toLowerCase())continue;
                const duration=R.modelRuleDuration(rule,record.binding.clips);
                for(const effect of R.modelEffectsToFire(rule,Number.isFinite(duration)?duration:Math.max(1,rule.period||1),record.fxT,now)){
                    const id='rulefx:'+(this.cueId=(this.cueId||0)+1);
                    if(effect.effect){const definition=(record.effects||[]).find(e=>e.name===effect.effect);if(definition?.animation)this.queueEffect(id,record,definition,true);}
                    else if(effect.animation)this.queueEffect(id,record,{animation:effect.animation,anchor:{part:'',offset:[0,.5,0]},scale:1,rotate:[0,0,0],loop:false},true);
                    if(effect.se&&root.AudioManager?.playSe)root.AudioManager.playSe(effect.se);
                }
            }
            record.fxT=now;
        }
        effectActive(record,effect) {
            if(record.chosenEffects?.has(effect.name))return true;
            return effect.trigger==='always'||effect.trigger==='idle'&&!record.moving||['moving','walking','dashing'].includes(effect.trigger)&&!!record.moving&&(effect.trigger!=='dashing'||record.action?.name==='run');
        }
        propAction(record) {
            const R=root.Reactor3D;
            record.animationFrame+=(this.frame-(record.animationRealFrame??this.frame))*(record.spec.animationSpeed??100)/100;record.animationRealFrame=this.frame;
            let name=record.sequence[record.sequenceIndex];if(!name)return null;
            const rule=record.rules.find(rule=>rule.trigger==='action'&&rule.name===name),duration=rule?R.modelRuleDuration(rule,record.binding?.clips):0;
            if(!rule||record.animationFrame-record.animationStart>=duration){
                record.sequenceIndex++;if(record.sequenceIndex>=record.sequence.length&&record.spec.repeat)record.sequenceIndex=0;
                record.animationStart=record.animationFrame;name=record.sequence[record.sequenceIndex];
            }
            return name?{name,frame:record.animationStart}:null;
        }
        /**
         * Whether this room draws the shared shadow rows this frame (the map's
         * own, see `Reactor3D.prepareWorldFrame`). Its lit programs follow: on a
         * change they are compiled again, the others' uniforms never reused.
         */
        claimShadows() {
            const R=root.Reactor3D;
            const shadowed=!!(this.settings.projection!=='2d'&&R.Shadows&&R.claimShadows(this.renderer)&&R.shadowsWanted(this.map));
            if(shadowed!==!!this._shadowed){
                this._shadowed=shadowed;
                // Keep each material's live program (no m.dispose()): customProgramCacheKey already separates
                // `|room-shadows`, so `needsUpdate` lets ShaderWarmup.recompile keep drawing battlers seamlessly
                // while the new variant compiles instead of hiding every model in the room for seconds mid-stride.
                this.scene.traverse(node=>{for(const m of [node.material].flat().filter(Boolean))if(m.__battleRoomLight){m.needsUpdate=true;root.Reactor3D?.touchMaterial?.(m);}});
            }
            return shadowed;
        }
        // The map's ambient as the map shows it now: an AmbientLight command's ease included.
        roomAmbient() {
            const R=root.Reactor3D,a=this.map.reactor3d?.lighting||{};
            const live=R.ambientFor&&typeof $dataMap!=='undefined'&&$dataMap===this.map&&(a.ambient!==undefined||!!(R.ambientOverride&&R.ambientOverride()));
            return live?R.ambientFor(this.map):{intensity:a.ambient??1,colour:R.parseColour(a.ambientColour??'#ffffff')};
        }
        roomLights() {
            const R=root.Reactor3D;
            return R.readMapLights(this.map).flatMap((light,index)=>{
                if(light.on===false||this.assets.lightIsOn&&!this.assets.lightIsOn(light))return [];
                const animated=R.animateLight(light,this.frame,index,light.radius,light.intensity);
                const result={...light,...animated,colour:light.color,yaw:-light.yaw,id:'room:'+index,priorityIntensity:light.intensity,attached:!!light.attach};
                if(animated.radius!==light.radius)result.baseRadius=light.radius;
                if(light.type===R.LIGHT_SUN&&light.daylight!=='fixed'&&R.sunAtDaylight){const sun=R.sunAtDaylight(light,result.colour,result.intensity,R.daylight(this.roomAmbient()),{});result.colour=sun.colour;result.intensity=sun.intensity;}// the room's sun at the map's time of day// its own id: a shadow row follows it by id, and names repeat
                if(light.attach){
                    const record=light.attach.player?(this.models.get('actor:0')||this.billboards.get('actor:0')):(this.models.get('event:'+light.attach.event)||this.billboards.get('event:'+light.attach.event));
                    if(!record)return [];result.x+=record.position.x+.5;result.y+=record.position.y+.5;result.height+=(record.position.z||0);
                    if(light.followFacing)result.yaw-=record.position.facing||0;
                }
                return [result];
            });
        }
        buildMapMedia() {
            const T=root.THREE, rows=this.map.reactor3d?.mediaSurfaces;
            if(!Array.isArray(rows)||!rows.length)return;
            const effects=rows.flatMap(raw=>{
                if(!raw||typeof raw!=='object')return [];
                const file=String(raw.movie||raw.file||'');
                if(!file||file.startsWith('/')||file.includes('\\')||file.split('/').includes('..')||!/\.(png|jpe?g|webp|jxl|mp4|webm|ogv)$/i.test(file))return [];
                const number=(key,fallback)=>Number.isFinite(Number(raw[key]))?Number(raw[key]):fallback;
                const bool=(key,fallback)=>raw[key]==null?fallback:raw[key]===true||raw[key]==='true';
                let worldCorners=raw.worldCorners;
                try{if(typeof worldCorners==='string')worldCorners=JSON.parse(worldCorners);}catch(_){worldCorners=null;}
                if(!Array.isArray(worldCorners)||worldCorners.length!==4||worldCorners.some(p=>!Number.isFinite(p?.x)||!Number.isFinite(p?.y)))worldCorners=null;
                const surface={worldCorners,x:number('x',0),y:number('y',0),z:number('z',0),width:Math.max(1,number('width',320)),height:Math.max(1,number('height',180)),
                    scaleX:number('scaleX',1),scaleY:number('scaleY',1),rotationX:number('rotationX',0),rotationY:number('rotationY',0),rotationZ:number('rotationZ',0),
                    depth:number('depth',0),layer:number('layer',3),opacity:Math.max(0,Math.min(1,number('opacity',255)/255)),cullingDistance:number('cullingDistance',0),scanlines:Math.max(0,Math.min(1,number('scanlines',0)))};
                return [{type:'video',trigger:'always',surface,video:{file,loop:bool('loop',true),audio:!bool('muted',true),volume:number('volume',100),playbackRate:number('playbackRate',1)}}];
            });
            const object=new T.Group();this.scene.add(object);this.mapMedia={object,effects,media:new Map()};
        }
        // Battle previews also run in the editor, without the game media manager.
        applyMediaCorners(geometry,corners,width,height) {
            const p=geometry.getAttribute('position');
            [0,1,3,2].forEach((c,i)=>p.setXYZ(i,corners[c].x*width,-corners[c].y*height,0));
            p.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingBox();geometry.computeBoundingSphere();
        }
        updateMapMediaPlane(media, surface) {
            const R=root.Reactor3D,T=root.THREE,tile=this.assets.tileSize||48,plane=media.plane;
            if(!media._mapPlaced){
                plane.position.set(surface.x+.5,R.elevationAt(this.map,Math.round(surface.x),Math.round(surface.y))+surface.z+surface.height/tile*Math.abs(surface.scaleY)/2,surface.y+.5+surface.depth);
                plane.rotation.set(surface.rotationX*Math.PI/180,surface.rotationY*Math.PI/180,surface.rotationZ*Math.PI/180,'XYZ');
                plane.scale.set(surface.width/tile*surface.scaleX,surface.height/tile*surface.scaleY,1);
                if(surface.worldCorners && media.worldCorners!==surface.worldCorners){
                    this.applyMediaCorners(plane.geometry,surface.worldCorners,1,1);
                    if(media.scanline)this.applyMediaCorners(media.scanline.mesh.geometry,surface.worldCorners,1,1);
                    media.worldCorners=surface.worldCorners;
                }
                plane.material.transparent=true;plane.material.opacity=surface.opacity;
                plane.material.depthTest=surface.layer<5;plane.material.depthWrite=surface.layer<5;plane.renderOrder=surface.layer>=5?10000:0;
                if(surface.scanlines && !media.scanline){
                    const canvas=document.createElement('canvas');canvas.width=2;canvas.height=4;
                    const ctx=canvas.getContext('2d');ctx.fillStyle='rgba(0,0,0,'+(surface.scanlines*.5)+')';ctx.fillRect(0,0,2,2);
                    const texture=new T.CanvasTexture(canvas);texture.wrapS=texture.wrapT=T.RepeatWrapping;texture.repeat.set(surface.width/2,surface.height/4);texture.generateMipmaps=false;texture.minFilter=T.NearestFilter;texture.magFilter=T.NearestFilter;
                    const mesh=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({map:texture,side:T.DoubleSide,transparent:true,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1,toneMapped:false,opacity:surface.opacity}));
                    if(surface.worldCorners)this.applyMediaCorners(mesh.geometry,surface.worldCorners,1,1);
                    plane.add(mesh);media.scanline={mesh,texture};
                }
                plane.updateMatrixWorld(true);
                media._mapPlaced=true;
            }
            plane.visible=!!media.texture&&(!surface.cullingDistance||this.camera.position.distanceTo(plane.position)<=surface.cullingDistance);
        }
        updateMedia(record) {
            const R=root.Reactor3D,T=root.THREE;record.media||=new Map();
            for(const [index,effect] of (record.effects||[]).entries()){
                if(effect.type!=='video'||!effect.video?.file)continue;
                const active=this.effectActive(record,effect);let media=record.media.get(index);
                if(!active){if(media){this.stopMedia(media);record.media.delete(index);}continue;}
                if(!media){
                    const image=/\.(png|jpe?g|webp|jxl)$/i.test(effect.video.file);
                    // A picture goes through the game's own image loader where there is one (assets.loadImage), so an
                    // encrypted deployment's .png_ is read as Show Picture reads it; a movie, and the editor, by its URL.
                    const loaded=image&&this.assets.loadImage?this.assets.loadImage(effect.video.file):null,url=loaded?'':this.assets.mediaUrl?.(effect.video.file);
                    media={};record.media.set(index,media);if(!loaded&&!url){media.failed=true;this.assets.warn?.('Missing room media: '+effect.video.file);continue;}
                    const plane=new T.Mesh(new T.PlaneGeometry(1,1),new T.MeshBasicMaterial({side:T.DoubleSide,toneMapped:false}));
                    media.plane=plane;plane.visible=false;plane.userData.__reactorOverlay=true;record.object.add(plane);
                    const failed=error=>{if(media.disposed||media.failed)return;media.failed=true;plane.visible=false;media.clearGesture?.();if(!media.shared)media.element?.pause?.();this.assets.warn?.('Could not play room media: '+effect.video.file+(error?.message?' ('+error.message+')':''));};
                    media.fail=failed;
                    if(!image&&!loaded){
                        // Share one <video> decoder + VideoTexture per unique (url, loop, muted, volume, playbackRate)
                        // across all props in the room so 10+ monitors don't run 10+ concurrent hardware decoders & uploads.
                        const loop=effect.video.loop!==false;
                        const muted=this.assets.muteMedia===true||!effect.video.audio;
                        const volume=Math.max(0,Math.min(1,(effect.video.volume??100)/100));
                        const rate=Math.max(.05,Math.min(16,effect.video.playbackRate||1));
                        const key=url+'|'+(loop?1:0)+'|'+(muted?1:0)+'|'+volume.toFixed(2)+'|'+rate.toFixed(2);
                        this._sharedMedia||=new Map();
                        let shared=this._sharedMedia.get(key);
                        const bindShared=()=>{
                            if(media.disposed||media.failed||!shared.texture)return;
                            media.texture=shared.texture;plane.material.map=media.texture;if(plane.__rrOrigMat)plane.__rrOrigMat.map=media.texture;plane.material.needsUpdate=true;plane.visible=true;if(this.scene)this.scene.__rrMatDirty=true;
                        };
                        media._onSharedReady=bindShared;media._onSharedFail=failed;
                        if(shared){
                            shared.refs++;media.shared=shared;media.element=shared.element;
                            if(shared.failed)failed(shared.failError);
                            else if(shared.texture)bindShared();
                            else{shared.onReady.add(bindShared);shared.onFail.add(failed);}
                        } else {
                            const element=document.createElement('video');
                            shared={key,refs:1,element,texture:null,failed:false,failError:null,disposed:false,onReady:new Set([bindShared]),onFail:new Set([failed])};
                            shared.fail=error=>{
                                if(shared.disposed||shared.failed)return;
                                shared.failed=true;shared.failError=error;shared.clearGesture?.();element.pause?.();
                                for(const fn of shared.onFail)fn(error);
                                shared.onReady.clear();shared.onFail.clear();
                            };
                            this._sharedMedia.set(key,shared);
                            media.shared=shared;media.element=element;
                            element.onerror=shared.fail;
                            element.onloadeddata=()=>{
                                if(shared.disposed||shared.failed||!element.videoWidth)return;
                                if(!shared.texture){
                                    const tex=new T.VideoTexture(element);
                                    root.RPGReactorMediaSurfaces?.watchVideoImport?.(tex,this.renderer);
                                    tex.colorSpace=T.SRGBColorSpace;tex.generateMipmaps=false;tex.minFilter=T.LinearFilter;tex.needsUpdate=true;
                                    shared.texture=tex;
                                }
                                for(const fn of shared.onReady)fn();
                                shared.onReady.clear();
                            };
                            element.loop=loop;element.muted=muted;element.volume=volume;element.defaultMuted=muted;element.preload='auto';element.playsInline=true;element.playbackRate=rate;
                            element.src=url;
                            this.playMedia(shared);
                        }
                    } else {
                        const element=loaded?null:new Image();media.element=element;media.bitmap=loaded;
                        const ready=()=>{const source=loaded?loaded.image||loaded.canvas:element;if(media.disposed||media.failed||!source||!(source.naturalWidth||source.width))return;
                            if(!media.texture){media.texture=new T.Texture(source);media.texture.colorSpace=T.SRGBColorSpace;media.texture.generateMipmaps=false;media.texture.minFilter=T.LinearFilter;media.texture.needsUpdate=true;plane.material.map=media.texture;if(plane.__rrOrigMat)plane.__rrOrigMat.map=media.texture;plane.material.needsUpdate=true;if(this.scene)this.scene.__rrMatDirty=true;}
                            plane.visible=true;
                        };
                        if(loaded){media.poll=()=>{if(loaded.isError?.())failed(new Error('the picture could not be read'));else if(loaded.isReady?.()){media.poll=null;ready();}};media.poll();}
                        else{element.onerror=failed;element.onload=ready;element.src=url;}
                    }
                }
                media.poll?.();
                if(media.texture?.userData?.rrImportFailed&&!media.failed)(media.shared||media).fail(new Error('Video frames cannot reach the drawing GPU'));
                if(media.failed||!media.plane)continue;
                if(effect.surface){this.updateMapMediaPlane(media,effect.surface);continue;}
                if(record.isStaticProp&&record.matricesHeld&&media._placedStatic)continue;
                const world=R.effectAnchorWorld(record.object,effect,this._mediaVec||(this._mediaVec=new T.Vector3()));if(!world)continue;
                const local=this._mediaLocal||(this._mediaLocal=new T.Vector3());
                media.plane.position.copy(record.object.worldToLocal(local.copy(world)));
                const rotate=effect.rotate||[0,0,0];media.plane.rotation.set(rotate[0]*Math.PI/180,rotate[1]*Math.PI/180,rotate[2]*Math.PI/180,'YXZ');
                const pose=R.effectAnchorQuaternion(record.object,effect,this._mediaPose||(this._mediaPose=new T.Quaternion()));
                const turn=record.object.getWorldQuaternion(this._mediaTurn||(this._mediaTurn=new T.Quaternion()));
                const turnInv=this._mediaTurnInv||(this._mediaTurnInv=new T.Quaternion());
                media.plane.quaternion.premultiply(turnInv.copy(turn).invert().multiply(pose).multiply(turn));
                const size=R.videoEffectSize(effect,record.object.userData.glbSize),axes=R.scaleAxes(effect.scale);media.plane.scale.set(size[0]*axes[0],size[1]*axes[1],1);
                media.plane.updateMatrixWorld(true);
                if(record.isStaticProp&&record.matricesHeld)media._placedStatic=true;
            }
        }
        playMedia(media) {
            if(media.disposed||media.failed||media.playPending)return;
            const clearGesture=()=>{
                if(!media.retryGesture)return;
                for(const type of ['pointerdown','keydown','touchend'])document.removeEventListener(type,media.retryGesture,true);
                media.retryGesture=null;
            };
            media.clearGesture=clearGesture;
            const rejected=error=>{
                media.playPending=false;
                if(media.disposed||media.failed)return;
                // Autoplay may be denied by the browser/iframe. A pause or load
                // can also interrupt startup. Neither makes the media invalid.
                if(error?.name==='NotAllowedError'||error?.name==='AbortError'){
                    if(!media.retryGesture){
                        media.retryGesture=()=>this.playMedia(media);
                        for(const type of ['pointerdown','keydown','touchend'])document.addEventListener(type,media.retryGesture,true);
                    }
                    return;
                }
                media.fail(error);
            };
            media.playPending=true;
            try {
                const promise=media.element.play();
                Promise.resolve(promise).then(()=>{media.playPending=false;clearGesture();},rejected);
            } catch(error) {rejected(error);}
        }
        stopMedia(media) {
            if(media.disposed)return;media.disposed=true;media.clearGesture?.();
            if(media.shared){
                const shared=media.shared;media.shared=null;
                shared.onReady.delete(media._onSharedReady);shared.onFail.delete(media._onSharedFail);
                shared.refs--;
                if(shared.refs<=0&&!shared.disposed){
                    shared.disposed=true;shared.clearGesture?.();
                    const el=shared.element;if(el){el.onload=el.onerror=el.onloadeddata=null;el.pause?.();el.removeAttribute?.('src');el.load?.();}
                    shared.texture?.dispose();
                    this._sharedMedia?.delete(shared.key);
                }
            } else {
                const element=media.element;if(element){element.onload=element.onerror=element.onloadeddata=null;element.pause?.();element.removeAttribute?.('src');element.load?.();}
                media.texture?.dispose();
            }
            if(media.scanline){media.scanline.mesh.geometry.dispose();media.scanline.mesh.material.dispose();media.scanline.texture.dispose();}
            media.plane?.removeFromParent();media.plane?.geometry.dispose();media.plane?.material.dispose();
        }
        useOverlayEffects() {
            const Gr=root.Graphics;
            return !!(this.view&&this.view.isWebGPU&&this.view.isWebGPU()&&Gr&&Gr.effekseer&&Gr._effekseerGL&&Gr._effekseerCanvas);
        }
        updateEffects() {
            const R=root.Reactor3D,T=root.THREE,G=R.GpuEffects;
            if (!root.effekseer || !this.assets.animation || !this.assets.effectUrl) return;
            // A room owns one native context and a bounded set of render targets (or uses the Graphics WebGL1 overlay on WebGPU).
            for (const [key,r] of this.models) if(r.object) for(const [index,e] of (r.effects||[]).entries()) {
                if (!e.animation || !this.effectActive(r,e)) {const old=this.effectPlays.get(key+':'+index);if(old){this.stopEffect(old);this.effectPlays.delete(old.id);}continue;}
                const id=key+':'+index;if(this.effectPlays.has(id)||this.effectPlays.size>=16)continue;
                this.queueEffect(id,r,e);
            }
            const entry=this.effectContext;
            const overlayMode=(!entry||entry.disposed)&&this.useOverlayEffects();
            if(!overlayMode&&(!entry||entry.disposed))return;
            const efx=overlayMode?root.Graphics.effekseer:entry.context;
            const gl=overlayMode?root.Graphics._effekseerGL:null;
            const overlay=overlayMode?root.Graphics._effekseerCanvas:null;
            try {
                // On WebGL2 shared context, GpuEffects.update advances once/frame; on WebGPU overlayMode, SceneManager.updateMain
                // already calls Graphics.effekseer.update() once/frame.
                efx._makeContextCurrent?.();
                if(!overlayMode&&!this.effectsPaused&&!G.advancedByGame?.(entry))efx.update(this.effectsDelta??1);
                for(const play of this.effectPlays.values()) {
                    if(play.failed || play.pending && Date.now()-play.createdAt>15000){this.stopEffect(play);this.effectPlays.delete(play.id);continue;}
                    if(play.pending)continue;
                    if(play.transient&&!this.effectsPaused)this.advanceCue(play,this.effectsDelta??1);
                    // A released play ends with its last particle, or its fade (releaseStep); it never starts over.
                    if(play.release&&(!play.handle?.exists||(!this.effectsPaused&&this.releaseStep(play,this.effectsDelta??1)))){this.stopEffect(play);this.effectPlays.delete(play.id);continue;}
                    if(!play.handle?.exists) {
                        if(play.started&&!play.effect.loop){if(play.transient){if(this.cueOver(play)){this.stopEffect(play);this.effectPlays.delete(play.id);}else if(play.quad)play.quad.mesh.visible=false;}else if(play.quad)play.quad.mesh.visible=false;continue;}
                        play.handle=efx.play(play.native,0,0,0);play.started=true;
                    }
                    const h=play.handle;if(!h)continue;
                    const e=play.effect,a=play.animation,o=play.owner.object;
                    if(!R.effectAnchorWorld(o,e,play.world))continue;
                    if(play.group)this.cueCentre(play);
                    if(play.offset){play.world.x+=play.offset.x||0;play.world.y+=play.offset.z||0;play.world.z+=play.offset.y||0;}
                    if(play.transient&&(a.offsetX||a.offsetY))this.cueShift(play.world,a.offsetX||0,a.offsetY||0);
                    // A battle animation is the size it is on the battle screen, worked out once where it starts (cueUnit). An
                    // effect a model carries, or one a sequence gives a span, is sized to what it rides: a model's span, or two
                    // tiles (a battler's height) for a billboard such as a sprite or a projectile's carrier.
                    if(play.cue&&!(play.cueUnit>0))play.cueUnit=this.cueUnit(play.world);
                    const axes=R.scaleAxes(e.scale),unit=(play.cue?play.cueUnit:(play.span||R.modelSpanTiles(o)||2)/26)*((a.scale||100)/100),rotate=e.rotate||[0,0,0],rotation=a.rotation||{};
                    h.setSpeed?.((a.speed??100)/100);h.setLocation(play.world.x,play.world.y,play.world.z);h.setScale(...axes.map(v=>v*unit));
                    h.setRotation((rotate[0]+(rotation.x||0))*Math.PI/180,(rotate[1]+(rotation.y||0))*Math.PI/180+o.rotation.y,(rotate[2]+(rotation.z||0))*Math.PI/180);
                    if(!play.quad){
                        const canvas=document.createElement('canvas');
                        canvas.width=overlayMode?256:4;canvas.height=overlayMode?256:4;
                        play.scratch=canvas;
                        play.quad=R.EffekseerScene.quadFor(canvas);
                        if(play.quad&&play.quad.texture)play.quad.texture.__rrUnbundled=true;
                        this.scene.add(play.quad.mesh);
                    }
                    const size=this.passSize();
                    if(overlayMode){
                        const screenW=overlay.width||size.width,screenH=overlay.height||size.height;
                        let drawX=0,drawY=0,drawW=screenW,drawH=screenH,s=1;
                        const clip=this._efxClip||(this._efxClip=new T.Vector4());
                        clip.set(play.world.x,play.world.y,play.world.z,1).applyMatrix4(this.camera.matrixWorldInverse).applyMatrix4(this.camera.projectionMatrix);
                        const atX=(clip.x/clip.w+1)*0.5,atY=(clip.y/clip.w+1)*0.5;
                        if(!play.transient&&!play.cue&&R.EffekseerScene?.screenRect){
                            const span=play.span||R.modelSpanTiles(o)||2;
                            const radius=R.EffekseerScene.effectRadius?R.EffekseerScene.effectRadius(span,a,axes):span*2;
                            const budget=screenW*screenH*(R.EffekseerScene.passBudget?R.EffekseerScene.passBudget():0.25);
                            const rect=clip.w>0?R.EffekseerScene.screenRect(this.camera,play.world,radius,screenW,screenH,budget,32):null;
                            if(!rect){play.quad.mesh.visible=false;continue;}
                            s=rect.scale;drawW=Math.max(1,Math.round(rect.w*s));drawH=Math.max(1,Math.round(rect.h*s));drawX=Math.round(rect.x*s);drawY=Math.round(rect.y*s);
                        }
                        // Read back by a worker where the copy makes the game wait (Reactor3D.EffectCopy); a play's first
                        // picture, and one that outgrew its canvas, are copied here.
                        const C=R.EffectCopy,scratch=play.scratch,u=play.quad.material.uniforms,step=root.Graphics.frameCount;
                        const box={x0:(drawX/s)/screenW,y0:(drawY/s)/screenH,sw:(drawW/s)/screenW,sh:(drawH/s)/screenH};
                        const apart=C.ready()&&clip.w>0&&!!play.quad._texInited&&scratch.width>=drawW&&scratch.height>=drawH;
                        if(!apart||C.due(play,step!==play._copyStep)){
                            play._copyStep=step;
                            efx._makeContextCurrent?.();
                            root.Graphics._effekseerOverlayDirty=true;
                            gl.viewport(0,0,Math.round(screenW*s),Math.round(screenH*s));
                            gl.enable(gl.SCISSOR_TEST);
                            gl.scissor(drawX,drawY,drawW,drawH);
                            gl.clearColor(0,0,0,0);
                            gl.clear(gl.COLOR_BUFFER_BIT|gl.DEPTH_BUFFER_BIT);
                            // Convert WebGPU [0, 1] NDC Z projection matrix to WebGL1 [-1, +1] for Effekseer WASM.
                            let efxProj=this.camera.projectionMatrix.elements;
                            if(this.camera.coordinateSystem===2001){
                                const pGl=this._efxGlProj||(this._efxGlProj=new Float32Array(16));
                                pGl.set(efxProj);
                                pGl[2]=2*efxProj[2]-efxProj[3];pGl[6]=2*efxProj[6]-efxProj[7];pGl[10]=2*efxProj[10]-efxProj[11];pGl[14]=2*efxProj[14]-efxProj[15];
                                efxProj=pGl;
                            }
                            efx.setProjectionMatrix(efxProj);
                            efx.setCameraMatrix(this.camera.matrixWorldInverse.elements);
                            efx.beginDraw();
                            efx.drawHandle(h);
                            efx.endDraw();
                            root.Graphics.settleEffekseerState?.();
                            gl.disable(gl.SCISSOR_TEST);
                            const sent=apart&&C.send(this.renderer,play,overlay,{x:drawX,y:overlay.height-drawY-drawH,w:drawW,h:drawH},
                                {...box,x:atX,y:atY,w:clip.w,u:drawW/scratch.width,v:drawH/scratch.height});
                            if(!sent){
                                const needW=Math.min(screenW,Math.max(256,Math.ceil(drawW/256)*256));
                                const needH=Math.min(screenH,Math.max(256,Math.ceil(drawH/256)*256));
                                let resized=false;
                                if(scratch.width<needW||scratch.height<needH){
                                    scratch.width=Math.max(scratch.width,needW);
                                    scratch.height=Math.max(scratch.height,needH);
                                    play.quad.texture.dispose();
                                    resized=true;
                                }
                                const dstY=scratch.height-drawH;
                                const ctx=scratch.getContext('2d');
                                ctx.clearRect(0,0,scratch.width,scratch.height);
                                ctx.drawImage(overlay,drawX,overlay.height-drawY-drawH,drawW,drawH,0,dstY,drawW,drawH);
                                u.uvScale.value.set(drawW/scratch.width,drawH/scratch.height);
                                play.quad.texture.needsUpdate=true;
                                if(resized||!play.quad._texInited){play.quad._texInited=true;this.renderer?.initTexture?.(play.quad.texture);}
                                else C.sample(this.renderer,play.quad.texture);
                                C.overtake(play);
                            }
                        }
                        u.resolution.value.set(size.width,size.height);
                        u.rectMin.value.set(box.x0,box.y0);
                        u.rectSize.value.set(box.sw,box.sh);
                        if(play._shown){
                            u.uvScale.value.set(play._shown.u,play._shown.v);
                            if(clip.w>0)C.place(play._shown,atX,atY,clip.w,u.rectMin.value,u.rectSize.value);
                            else{u.rectMin.value.set(play._shown.x0,play._shown.y0);u.rectSize.value.set(play._shown.sw,play._shown.sh);}
                        }
                        R.EffekseerScene.standQuad(play.quad.mesh,play.world,this.camera);
                        play.quad.mesh.visible=true;
                        continue;
                    }
                    // At the pixels the room's pass is drawn at (its quad reads it by the pass's own pixels), as a map's effects are.
                    // Prop effects (e.g. Reactor Core) use a tight screen bounding box + pass budget (skipping offscreen plays)
                    // instead of drawing two full-screen 1472x832 FBOs every frame.
                    let target=null,rectMinX=0,rectMinY=0,rectSizeX=1,rectSizeY=1;
                    if(!play.transient&&!play.cue&&R.EffekseerScene?.screenRect){
                        const clip=this._efxClip||(this._efxClip=new T.Vector4());
                        clip.set(play.world.x,play.world.y,play.world.z,1).applyMatrix4(this.camera.matrixWorldInverse).applyMatrix4(this.camera.projectionMatrix);
                        const span=play.span||R.modelSpanTiles(o)||2;
                        const radius=R.EffekseerScene.effectRadius?R.EffekseerScene.effectRadius(span,a,axes):span*2;
                        const budget=size.width*size.height*(R.EffekseerScene.passBudget?R.EffekseerScene.passBudget():0.25);
                        const rect=clip.w>0?R.EffekseerScene.screenRect(this.camera,play.world,radius,size.width,size.height,budget,32):null;
                        if(!rect){play.quad.mesh.visible=false;continue;}
                        const s=rect.scale,drawW=Math.max(1,Math.round(rect.w*s)),drawH=Math.max(1,Math.round(rect.h*s)),drawX=Math.round(rect.x*s),drawY=Math.round(rect.y*s);
                        target=G.draw(entry,play,drawW,drawH,{x:-drawX,y:-drawY,width:Math.round(size.width*s),height:Math.round(size.height*s)},this.camera.projectionMatrix.elements,this.camera.matrixWorldInverse.elements,h);
                        rectMinX=(drawX/s)/size.width;rectMinY=(drawY/s)/size.height;rectSizeX=(drawW/s)/size.width;rectSizeY=(drawH/s)/size.height;
                    } else {
                        target=G.draw(entry,play,size.width,size.height,{x:0,y:0,width:size.width,height:size.height},this.camera.projectionMatrix.elements,this.camera.matrixWorldInverse.elements,h);
                    }
                    if(target){G.bindQuad(play.quad,target);const u=play.quad.material.uniforms;u.resolution.value.set(size.width,size.height);u.rectMin.value.set(rectMinX,rectMinY);u.rectSize.value.set(rectSizeX,rectSizeY);R.EffekseerScene.standQuad(play.quad.mesh,play.world,this.camera);play.quad.mesh.visible=true;}
                    else play.quad.mesh.visible=false;
                    entry.context._makeContextCurrent();
                }
            } finally { if(!overlayMode){G.restoreDefault();this.releaseContext();} }
        }
        queueEffect(id,owner,effect,transient=false) {
            const R=root.Reactor3D,G=R.GpuEffects,animation=this.assets.animation?.(effect.animation);
            if(!root.effekseer||!animation?.effectName||this.effectPlays.size>=16)return false;
            // On the shared context the effects run on the viewport's own effect context, shared with the map.
            // On WebGPU (where GpuEffects WebGL-shared context is unavailable), run via Graphics.effekseer WebGL1 overlay.
            this.effectContext ||= this.view?G.forViewport(this.view):G.create(this.renderer,0);
            const entry=this.effectContext;
            const overlayMode=(!entry||entry.disposed)&&this.useOverlayEffects();
            if(!overlayMode&&(!entry||entry.disposed))return false;
            const efx=overlayMode?root.Graphics.effekseer:entry.context;
            const play={id,owner,effect,animation,world:new THREE.Vector3(),pending:true,transient,overlay:overlayMode,_efx:overlayMode?efx:null,createdAt:Date.now(),age:0};
            this.effectPlays.set(id,play);
            if(!overlayMode)entry.loading++;
            let settled=false;
            play.releaseNative=()=>{
                if(play.pending||!play.native)return;
                const native=play.native;play.native=null;
                if(overlayMode){if(!play.failed&&root.Graphics?.effekseer===play._efx)play._efx.releaseEffect(native);}
                else if(!play.failed&&!entry.released)entry.context.releaseEffect(native);
            };
            const finish=failed=>{
                if(settled)return;
                settled=true;play.pending=false;play.failed=failed;
                try { if(play.stopped)play.releaseNative(); }
                finally { if(!overlayMode)G.loaded(entry); }
            };
            try {
                efx._makeContextCurrent?.();
                play.native=efx.loadEffect(this.assets.effectUrl(animation.effectName),1,()=>finish(false),()=>{finish(true);this.assets.warn?.('Missing room effect: '+animation.effectName);});
            }catch(error){finish(true);this.assets.warn?.(error);}
            finally{if(!overlayMode){G.restoreDefault();this.releaseContext();}}
            return true;
        }
        /**
         * Tiles an effect unit takes for a battle animation starting at `world`: what makes it as many pixels as on
         * the battle screen (2048 * h / (h + 40960) a unit on a screen h pixels tall), from how big a tile is drawn
         * there by the room's camera now.
         */
        cueUnit(world) {
            const T=root.THREE,camera=this.camera,height=this.height||1,width=this.width||height;
            camera.updateMatrixWorld?.();
            const up=new T.Vector3(0,1,0).applyQuaternion(camera.quaternion),a=world.clone().project(camera),b=world.clone().add(up).project(camera);
            const perTile=Math.hypot((b.x-a.x)*width/2,(b.y-a.y)*height/2),wanted=2048*height/(height+40960);
            return perTile>1e-6&&Number.isFinite(perTile)?wanted/perTile:2/26;
        }
        playAnimation(key,animationId,transform={}) {
            const owner=this.models.get(key)||this.billboards.get(key);if(!owner?.object)return false;
            const id='cue:'+(this.cueId=(this.cueId||0)+1);
            // On the middle of what it plays on, or on its feet when the animation says Align Bottom. A model stands
            // on its origin, its height its own (unscaled) units; a picture stands centred on its origin, one unit tall.
            const record=this.assets.animation?.(animationId),bottom=!!(record&&record.alignBottom),size=owner.object.userData?.glbSize;
            const rise=owner.billboard?(bottom?-.5:0):bottom?0:size&&size.y>0?size.y/2:.5;
            if(!this.queueEffect(id,owner,{animation:animationId,anchor:{part:'',offset:[0,rise,0]},scale:transform.scale??1,rotate:[0,0,0],loop:false},true))return false;
            const play=this.effectPlays.get(id);play.offset={...transform};if(transform.span>0)play.span=transform.span;else play.cue=true;
            return {isPlaying:()=>!this.disposed&&this.effectPlays.has(id)&&!play.failed&&(!play.pending||Date.now()-play.createdAt<15000),
                cancel:()=>{if(this.effectPlays.has(id)){this.stopEffect(play);this.effectPlays.delete(id);}},
                // Ended by letting it play out, as Sprite_Animation.release: the effect spawns nothing more and ends with its
                // last particle; `cap` frames on, what is left fades its colour out over `fade` frames. One not started yet is cut.
                release:(cap=300,fade=30)=>{
                    if(!this.effectPlays.has(id)||play.release)return;
                    if(play.pending||!play.handle?.exists){this.stopEffect(play);this.effectPlays.delete(id);return;}
                    play.release={left:Math.max(0,cap),fade:Math.max(1,fade),faded:0};
                    try{
                        if(play.overlay)root.Graphics?.effekseer?._makeContextCurrent?.();
                        else this.effectContext?.context._makeContextCurrent();
                        play.handle.stopRoot();
                    }catch(error){/* a lost context: the play ends with it */}finally{if(!play.overlay)root.Reactor3D.GpuEffects.restoreDefault();}
                }};
        }
        /** One update of a released play (playAnimation's release); true once it is over. */
        releaseStep(play,delta) {
            const release=play.release;
            if(release.left>0){release.left-=delta;return false;}
            release.faded+=delta;
            play.handle.setAllColor?.(255,255,255,Math.max(0,Math.round(255*(1-release.faded/release.fade))));
            return release.faded>=release.fade;
        }
        /**
         * One frame of a battle animation's timings, as the battle screen plays them (Sprite_Animation): its sounds, and
         * its flash timings on the frame each is set for. A flash on the target fades on the sprites the room's figures
         * take their look from, a flash of the screen is the game's own, Hide Target hides them for as long as it says.
         */
        advanceCue(play,delta) {
            const a=play.animation,from=play.age??0,next=from+delta,due=timing=>timing.frame>=from&&timing.frame<next,targets=play.targets||[];
            for(const timing of a.soundTimings||[])if(due(timing)&&timing.se?.name)this.assets.playSe?.(timing.se);
            for(const timing of a.flashTimings||[])if(due(timing)){
                if(timing.scope===2)root.$gameScreen?.startFlash?.([...timing.color],timing.duration);
                else if(timing.scope===3)play.hide=Math.max(play.hide||0,timing.duration);
                else if(timing.advancedFlash&&root.ReactorTargetFlash){
                    const TF=root.ReactorTargetFlash,running=play.flash?.settings?play.flash:null;
                    if(play.flash?.duration>0&&!running)for(const target of targets)target.setBlendColor?.([0,0,0,0]);
                    play.flash=TF.retrigger(running,TF.start(timing.color,timing.duration,timing.advancedFlash));
                }
                else{if(play.flash?.settings)this.clearCueFlash(play);play.flash={color:[...timing.color],duration:timing.duration};}
            }
            // A flash with a mode (reactor_target_flash.js) carries its settings; the stock one is a colour fading.
            if(play.flash?.settings){
                if(play.flash.duration>0){
                    const TF=root.ReactorTargetFlash,flash=TF.step(play.flash);
                    if(play.flash.duration>0)for(const target of targets)TF.show(target,flash,play);else this.clearCueFlash(play);
                }
            }
            else if(play.flash?.duration>0){const d=play.flash.duration--;play.flash.color[3]*=(d-1)/d;for(const target of targets)target.setBlendColor?.(play.flash.color);}
            if(play.hide>0){play.hide--;for(const target of targets)(play.hide>0?target.hide:target.show)?.call(target);}
            play.age=next;
        }
        clearCueFlash(play) {for(const target of play.targets||[])root.ReactorTargetFlash.clear(target,play);}
        /** A battle animation is over once its effect has ended (asked by the caller), its last timing has passed and no flash or hiding is left. */
        cueOver(play) {
            const a=play.animation;
            return play.age>Math.max(0,...(a.soundTimings||[]).concat(a.flashTimings||[]).map(t=>t.frame))&&!(play.flash?.duration>0)&&!(play.hide>0);
        }
        /**
         * Where one effect for several targets plays: the centre of them, or, for an animation set to the centre of
         * the screen, the point in the middle of the view as deep in the room as that centre.
         */
        cueCentre(play) {
            const R=root.Reactor3D,T=root.THREE,sum=new T.Vector3(),at=new T.Vector3();let count=0;
            for(const member of play.group)if(member.owner.object&&R.effectAnchorWorld(member.owner.object,member.effect,at)){sum.add(at);count++;}
            if(!count)return;
            play.world.copy(sum.multiplyScalar(1/count));
            if(play.centre==='view'){this.camera.updateMatrixWorld?.();play.world.project(this.camera);play.world.x=0;play.world.y=0;play.world.unproject(this.camera);}
        }
        /** An animation's Offset X and Y are pixels of the screen, Y down: the point moves that far as the room's camera sees it, no nearer and no farther. */
        cueShift(world,x,y) {
            this.camera.updateMatrixWorld?.();
            world.project(this.camera);world.x+=x*2/(this.width||1);world.y-=y*2/(this.height||1);world.unproject(this.camera);
        }
        /**
         * A battle animation with what the battle screen gives it besides the effect. `targets` are what its flashes and
         * Hide Target act on (setBlendColor, hide, show), one for each key. An animation set to each target is played
         * once for each by the caller; one set to the centre of the targets or of the screen is played once here, for
         * them all, with one set of sounds.
         */
        playAnimationOn(keys,animationId,transform={},targets=[]) {
            const record=this.assets.animation?.(animationId),ticket=this.playAnimation(keys[0],animationId,transform);if(!ticket)return false;
            const play=this.effectPlays.get('cue:'+this.cueId);
            play.targets=targets.filter(Boolean);
            if(record?.displayType>0){
                const bottom=!!record.alignBottom;
                play.centre=record.displayType===2?'view':'targets';
                // Each on its middle, or its feet with Align Bottom, as playAnimation places the one.
                play.group=keys.map(key=>this.models.get(key)||this.billboards.get(key)).filter(owner=>owner?.object).map(owner=>{const size=owner.object.userData?.glbSize;
                    return {owner,effect:{anchor:{part:'',offset:[0,owner.billboard?(bottom?-.5:0):bottom?0:size&&size.y>0?size.y/2:.5,0]}}};});
            }
            return ticket;
        }
        stopEffect(play) {
            if(play.stopped)return;
            play.stopped=play.done=true;
            const R=root.Reactor3D;
            // Cut short (a sequence skipped, the battle over): nobody is left hidden or flashing.
            if(play.hide>0){play.hide=0;for(const target of play.targets||[])target.show?.();}
            if(play.flash?.settings){play.flash.duration=0;this.clearCueFlash(play);}
            else if(play.flash?.duration>0){play.flash.duration=0;for(const target of play.targets||[])target.setBlendColor?.([0,0,0,0]);}
            try {
                if(play.overlay){if(play.handle&&root.Graphics?.effekseer===play._efx){play._efx._makeContextCurrent?.();play.handle.stop();}}
                else if(play.handle&&this.effectContext&&!this.effectContext.disposed){this.effectContext.context._makeContextCurrent();play.handle.stop();}
            }
            finally {
                try { play.releaseNative?.(); }
                finally { if(!play.overlay)R.GpuEffects.restoreDefault(); }
            }
            if(play.quad){play.quad.mesh.removeFromParent();play.quad.mesh.geometry.dispose();play.quad.material.dispose();play.quad.texture.dispose();}
            play._gpuEffectTarget?.dispose();play._gpuColourTarget?.dispose();
        }
        dispose() {
            if(this.disposed)return;this.disposed=true;this._owedWork=null;this._battleSpreadReady=false;this.cinematicShot=null;this.cinematicTransition=null;this.cinematicLinger=null;this.cinematicShown=null;
            for(const interpreter of this.interpreters||[])interpreter.terminate();
            if(root.$gameTroop?._interpreter?._reactorRoom===this)delete root.$gameTroop._interpreter._reactorRoom;
            for(const sprite of this.eventSprites?.values()||[]){sprite.removeFromParent();sprite.destroy();}
            this.interpreters=[];this.events?.clear();
            for(const balloon of this.balloons||[]){balloon._roomCharacter?.endBalloon();balloon.removeFromParent();balloon.destroy();}this.balloons=[];
            if(this.mapMedia){for(const media of this.mapMedia.media.values())this.stopMedia(media);this.mapMedia.object.removeFromParent();this.mapMedia=null;}
            for(const key of [...this.models.keys(),...this.billboards.keys()])this.remove(key);
            for(const play of this.effectPlays.values())this.stopEffect(play);this.effectPlays.clear();
            if(this._sharedMedia){for(const shared of this._sharedMedia.values()){if(!shared.disposed){shared.disposed=true;shared.clearGesture?.();const el=shared.element;if(el){el.onload=el.onerror=el.onloadeddata=null;el.pause?.();el.removeAttribute?.('src');el.load?.();}shared.texture?.dispose();}}this._sharedMedia.clear();}
            const standing=this.standing;
            if(standing&&this.world){delete this.world.guestModels;delete this.world.guestSubject;if(this.scene.userData)delete this.scene.userData.rrOwnLights;}
            if(!standing&&this.view&&root.Reactor3D?.LightVolume&&root.Reactor3D.LightVolume._scene===this.world)root.Reactor3D.LightVolume.reset(true);
            // The shared context, its renderer and its effect context belong to the viewport and live on.
            if(standing){if(this.view){this.releaseTarget();this.view._resetPixi();}root.Reactor3D.StandingMap.give(standing);}
            else if(this.view){this.releaseTarget();this.world?.destroy();this.view._resetPixi();}
            else{root.Reactor3D.GpuEffects.release(this.effectContext);this.world?.destroy();this.renderer?.dispose();this.renderer?.forceContextLoss();}
            if(this.hostReflections&&root.Reactor3D?.Reflections)root.Reactor3D.Reflections.wanted=true;
        }
    }
    /** What building a map's scene publishes for the map being played. */
    BattleRoomView.MAP_GLOBALS=['_surface','_facade','_eventProps','BILLBOARD_TILT'];
    root.ReactorBattleRoomView=BattleRoomView;
    if(typeof module!=='undefined'&&module.exports)module.exports=BattleRoomView;
})(globalThis);
