/* Opt-in battle rooms and sequence playback, installed after project plugins. */
(function(root) {
    'use strict';
    const B=root.ReactorBattleData, P={settings:B.empty(),sequences:[null],state:'idle',warnings:new Set()};
    const modelBitmapUpdates={actors:root.Sprite_Actor?.prototype.updateBitmap,enemies:root.Sprite_Enemy?.prototype.updateBitmap};
    root.ReactorBattlePresentation=P;
    P.warn=message=>{if(!P.warnings.has(String(message))){P.warnings.add(String(message));console.warn('Battle presentation:',message);}};
    P.json=async function(file,optional=false){
        if(Utils.isNwjs()){
            const fs=require('fs'),path=require('path');const name=path.join(path.dirname(process.mainModule.filename),file);
            if(optional&&!fs.existsSync(name))return null;
            return RRJson.read(fs,name);
        }
        const response=await fetch(file);if(optional&&response.status===404)return null;
        if(!response.ok)throw Error('Could not load '+file);return RRJson.parse(await response.arrayBuffer());
    };
    P.load=function(){
        if(P.state!=='idle')return;P.state='loading';
        // A battle test reads the Test_ copies the editor wrote from its unsaved database, when it wrote them.
        const testing=typeof DataManager.isBattleTest==='function'&&DataManager.isBattleTest();
        const battleFile=async name=>testing?(await P.json('data/Test_'+name,true))??P.json('data/'+name,true):P.json('data/'+name,true);
        Promise.all([battleFile('ActionSequences.json'),battleFile('BattlePresentation.json'),P.json('data/.BattlePresentation.pending.json',true)]).then(([sequences,settings,journal])=>{
            if(journal){if(journal.version!==1||!Array.isArray(journal.files))throw Error('Battle data recovery is required.');for(const entry of journal.files){if(entry.file==='ActionSequences.json')sequences=entry.previous?JSON.parse(entry.previous):null;if(entry.file==='BattlePresentation.json')settings=entry.previous?JSON.parse(entry.previous):null;}}
            for(const sequence of sequences||[])if(sequence)B.migrateSequence(sequence);if(settings)B.migrateSettings(settings);
            B.validateStore(sequences||[null],settings||B.empty());P.sequences=sequences||[null];P.settings=settings||B.empty();
        }).catch(P.warn).finally(()=>P.state='ready');
    };
    const dataReady=DataManager.isDatabaseLoaded;
    DataManager.isDatabaseLoaded=function(){P.load();return dataReady.call(this)&&P.state==='ready';};
    P.assets={
        image(kind,name){return new Promise((resolve,reject)=>{
            const bitmap=kind==='tilesets'?ImageManager.loadTileset(name):ImageManager.loadParallax(name);
            const start=Date.now();const check=()=>{if(bitmap.isError())reject(Error('Missing '+kind+'/'+name));else if(bitmap.isReady())resolve(bitmap);else if(Date.now()-start>15000)reject(Error('Timed out loading '+name));else setTimeout(check,30);};check();
        });},
        async model(spec){return {template:await Reactor3D.loadModel(spec.name,spec.ext,spec.file,spec.texture),sidecar:await Reactor3D.loadModelSidecar(spec.name)};},
        get screenHeight(){return Graphics.height;},get tileSize(){return $dataSystem.tileSize||48;},
        animation:id=>$dataAnimations[id],effectUrl:name=>EffectManager.makeUrl(name),playSe:se=>AudioManager.playSe(se),
        lightIsOn:light=>Reactor3D.lightIsOn(light),
        mediaUrl(file){const media=root.RPGReactorMediaSurfaces,isImage=media?.isImageFile(file),folder=isImage?'img/pictures':'movies';
            if(Utils.isNwjs()){const fs=require('fs'),path=require('path');if(!fs.existsSync(path.join(path.dirname(process.mainModule.filename),folder,file)))return '';}
            return media?(isImage?media.pictureUrl(file):media.movieUrl(file)):folder+'/'+file.split('/').map(encodeURIComponent).join('/');},
        // A picture through the game's image loader: an encrypted deployment's .png_ decrypts as Show Picture's does.
        loadImage(file){const name=/\.png$/i.test(file)?file.replace(/\.[^.]+$/,''):file;return ImageManager.loadPicture(name);},
        warn:P.warn
    };
    P.sequence=function(subject,action){
        // An action its vehicle makes for the one who rides it (reactor_vehicles_mount.js): the vehicle's guns fire,
        // the rider keeps its seat; no sequence plays the rider's own attack (owner, 2026-12-16: the Motorcycle
        // command's Attack fought with the rider's hand weapon).
        if(action?._rrVehicleSubject&&!subject?._rrVehicleIdentity)return null;
        const context={kind:DataManager.isSkill(action.item())?'skills':'items',itemId:action.item().id,
            isAttack:action.isAttack(),weaponIds:subject.weapons?.().map(w=>w.id)||[],
            classId:subject.isActor()?subject.currentClass?.()?.id:0,magical:action.isMagical?.(),animationId:action.item().animationId>0?action.item().animationId:subject.attackAnimationId1?.()||0,
            battlerKind:subject.isActor()?'actors':'enemies',battlerId:subject.isActor()?subject.actorId():subject.enemyId()};
        let sequence=B.resolve(P.settings,P.sequences,context);
        // In a Battle Room, an actor's attack with nothing set anywhere (no sequence on its weapon, the Attack skill, the
        // actor or its class) played the engine's own: a flat battle's step forward and swing, so the model stood still
        // while its target was hit (Elija with a Wooden Staff, troop 9, 2026-12-13). It plays the built-in phases
        // instead: to the target, the attack motion, the hit, back home. One set to the engine's own keeps it.
        if(!sequence&&context.isAttack&&subject.isActor()&&BattleManager._spriteset?._reactorRoom&&!B.resolvePresentation(P.settings,P.sequences,context).source){
            const actors={...(P.settings?.actors||{}),[context.battlerId]:{...(P.settings?.actors?.[context.battlerId]||{}),mode:'phases',phases:{}}};
            sequence=B.resolve({...(P.settings||{}),actors},P.sequences,context);
        }
        if(sequence?.steps.some(s=>(s.type==='animation'||s.type==='projectile'&&s.iconSource==='animation')&&s.animationId>0&&!$dataAnimations[s.animationId])){P.warn('A sequence animation is missing; existing action behavior is retained.');return null;}try{return sequence?B.expandCalls(sequence,P.sequences):null;}catch(error){P.warn(error);return null;}
    };
    // Whether a battler is drawn from a character sheet (rows per facing) rather than a side-view sheet (mirrored to turn).
    P.usesSheet=sprite=>P.graphicFor?.(sprite?._battler||sprite?._actor||sprite?._enemy)?.type==='character';
    // The way a battler faces, as a yaw: the pose of a running sequence, the
    // last Face Direction it was given, else toward its opponents in flat
    // battles (a party along the bottom looks up) or its side for sprite sheets.
    P.spriteYaw=(sprite,target)=>{
        if(sprite._reactorRoomPosition?.facing!==undefined)return sprite._reactorRoomPosition.facing;
        if(sprite._rrSequenceFacing!==undefined)return sprite._rrSequenceFacing;
        if(sprite._rrFacingYaw!==undefined)return sprite._rrFacingYaw;
        const battler=sprite._battler||sprite._actor||sprite._enemy;
        if(P.usesSheet(sprite)){
            const ss=SceneManager._scene?._spriteset,others=(target?[target]:battler?.opponentsUnit?.().aliveMembers?.()||[]).map(b=>ss?.findTargetSprite?.(b)).filter(Boolean);
            if(others.length){const cx=others.reduce((a,s)=>a+s.x,0)/others.length,cy=others.reduce((a,s)=>a+s.y,0)/others.length;if(Math.abs(cx-sprite.x)>1e-3||Math.abs(cy-sprite.y)>1e-3)return B.facingToward({x:sprite.x,y:sprite.y},{x:cx,y:cy});}
        }
        if(sprite._rrFacing)return sprite._rrFacing*90;
        const ss=SceneManager._scene?._spriteset,dest=target&&ss?.findTargetSprite?.(target);
        return (dest?Math.sign(dest.x-sprite.x)||-1:(battler?.isActor?.()?-1:1))*90;
    };
    // Victor Battle Motions vocabulary that imported sequences lean on: an
    // action steps forward instead of walking up when it is friendly, self,
    // magical, or a ranged weapon attack (attack motion type missile).
    P.installActionRules=function(){
        if(!root.Game_Action||!root.Game_Battler)return;
        if(!Game_Battler.prototype.isRangedWeapon)Game_Battler.prototype.isRangedWeapon=function(){const weapon=this.weapons?.()?.[0],motion=weapon&&$dataSystem.attackMotions?.[weapon.wtypeId];return !!motion&&motion.type===2;};
        if(!Game_Action.prototype.isRanged)Game_Action.prototype.isRanged=function(){return (this.isPhysical()||this.isAttack())&&!!this.subject()?.isRangedWeapon?.();};
        if(!Game_Action.prototype.isStepForward)Game_Action.prototype.isStepForward=function(){return this.isForFriend()||this.isForUser()||this.isMagical()||this.isRanged();};
        // Victor Dual Wield asked this before a second swing; without that plugin there is never one.
        if(root.BattleManager&&!BattleManager.isSecondAttack)BattleManager.isSecondAttack=function(){return false;};
    };
    P.compatibility=function(){
        const names=(PluginManager._scripts||[]).join(' ');
        const unsupported=names.match(/VE_BattleMotions|YEP_BattleEngineCore|VisuMZ_1_BattleCore/i)||(root.Lecode?.S_TBS?.commandOn?['LeTBS']:null);
        return unsupported ? 'The active '+unsupported[0]+' battle engine needs a presentation adapter. Existing behavior is retained.' : '';
    };
    // Of the log methods queued from `from` on, the popups and battler reactions (popupDamage, perform*) move ahead of the lines and waits, each group in its own order.
    P.gatherResultDisplay=(methods,from)=>{const added=methods.splice(from),now=m=>/^(popupDamage|perform)/.test(m?.name||'');methods.push(...added.filter(now),...added.filter(m=>!now(m)));};
    // A battle engine plugin that moves and draws the battlers itself keeps them: Reactor's battler
    // states (entry, idle, damage, victory...) stand aside for Victor's Battle Motions and the YEP and
    // VisuStella battle cores, and its battler graphics for Victor's Battle Motions and Battler Graphic Setup.
    P.enginePlugins=()=>{const scripts=root.PluginManager?._scripts||[];if(P._engineScripts!==scripts.length){P._engineScripts=scripts.length;const names=scripts.join(' ');P._engineStates=/VE_BattleMotions|YEP_BattleEngineCore|VisuMZ_1_BattleCore/i.test(names);P._engineGraphics=/VE_BattleMotions|VE_BattlerGraphicSetup/i.test(names);}return {states:P._engineStates,graphics:P._engineGraphics};};
    /**
     * How far a body's box (world units: a room tile `x` is world x + 0.5, its `y` world z + 0.5) reaches from
     * `to`, its battler's place, back along the line toward `from`: where that line leaves the box. 0 when they meet.
     */
    P.reachAlong=(box,from,to)=>{
        const dx=to.x-from.x,dy=to.y-from.y,length=Math.hypot(dx,dy);if(length<1e-6)return 0;
        const ux=dx/length,uy=dy/length,x0=box.min.x-.5,x1=box.max.x-.5,y0=box.min.z-.5,y1=box.max.z-.5;
        let t=Infinity;
        if(Math.abs(ux)>1e-6)t=Math.min(t,ux>0?(to.x-x0)/ux:(x1-to.x)/-ux);
        if(Math.abs(uy)>1e-6)t=Math.min(t,uy>0?(to.y-y0)/uy:(y1-to.y)/-uy);
        return Number.isFinite(t)?Math.max(0,t):0;
    };
    P.adapter=function(manager,subject,targets,stateOnly=false){
        const ss=manager._spriteset,room=ss?._reactorRoom;
        const visibleTargets=[...new Set(targets)],roles={user:ss?.findTargetSprite(subject)};
        visibleTargets.forEach((target,i)=>roles['target'+i]=ss?.findTargetSprite(target));
        roles.target=roles.target0;
        const homes={},saved=new Map();
        for(const [key,sprite] of Object.entries(roles))if(sprite){
            if(!saved.has(sprite))saved.set(sprite,{x:sprite.x,y:sprite.y,offsetX:sprite._offsetX,offsetY:sprite._offsetY,rotation:sprite.rotation,scaleX:sprite.scale?.x??1,scaleY:sprite.scale?.y??1,model:sprite._reactorBattler?.object,modelRotation:sprite._reactorBattler?.object?.rotation.clone(),modelScale:sprite._reactorBattler?.object?.scale.clone(),room:room&&sprite._reactorRoomPosition?{...sprite._reactorRoomPosition}:null});
            homes[key]=Object.assign({rotateX:0,rotateY:0,rotateZ:0,scale:1},room?{...sprite._reactorRoomPosition}:{x:sprite.x/48,y:sprite.y/48,z:0,facing:P.spriteYaw(sprite,targets[0]===sprite._battler?subject:targets[0])});
        }
        // In a battle room each body as it is posed: how far a target reaches back toward the user, and the user toward it (B.moveGoal).
        if(room?.boxOf&&root.THREE&&homes.user)for(const [key,sprite] of Object.entries(roles)){
            if(!(key.startsWith('target')||key==='user')||!sprite||!homes[key])continue;
            // (One who rides its vehicle up to what it strikes reaches as far as the vehicle does: reactor_vehicles_mount.js.)
            const record=(key==='user'&&P.rideRecord?.(room,subject))||room.models.get(sprite._reactorRoomKey);if(!record?.object)continue;
            const box=room.boxOf(record);if(!box||box.isEmpty())continue;
            // A target's reach back toward the user; the user's own toward its target (its weapon in hand counts).
            if(key==='user'){if(homes.target&&homes.target!==homes.user)homes.user.reach=P.reachAlong(box,homes.target,homes.user);}
            else homes[key].reach=P.reachAlong(box,homes.user,homes[key]);
        }
        const camera=room?{...room.settings.camera}:null,cameraSource=room?.settings.cameraSource;
        homes.camera=room?{x:camera.x,y:camera.y,z:camera.z}: {x:0,y:0,z:0};
        // Where each battler's posed parts stand, so a pose step starts from
        // the last one and the motion after a pose brings the parts home.
        const media=[],poseState=new Map();
        // A battler state's sequence cut short (an action, a reaction, a change of motion) resumes when it plays again while
        // the state lasts: an animation or sound it had already started is not started again, so a start piece before a loop
        // plays once for each time the state is added. A held animation is taken back instead (below). A sequence that ended
        // by itself plays all of them when it repeats. `started` is what this play started, or passed over as already played.
        const stateOwner=stateOnly?manager._rrStateOwner:null,resume=stateOwner&&roles.user?._rrStateResume,started=new Set();
        const resumed=resume&&resume.stateId===stateOwner.stateId&&resume.sequenceId===stateOwner.sequenceId?resume.steps:null;
        if(resumed)delete roles.user._rrStateResume;
        const playedBefore=step=>{if(!stateOwner)return false;const before=!!resumed?.has(step.id)&&!started.has(step.id);started.add(step.id);return before;};
        const adapter={media,context:{homes,target:homes.target,direction:homes.target&&homes.user&&homes.target.x<homes.user.x?-1:1},
            cue(step,start){
                const chosen=step._chosen|| (step.role==='allTargets'?visibleTargets:step.role==='target'?[visibleTargets[step.targetIndex??0]]:[subject]);
                if(step.type==='impact'){
                    // Drain the original occurrence list exactly once, preserving repeats.
                    adapter.pendingImpact=true;adapter.resolveNext();
                }else if(step.type==='camera'&&room){Object.assign(room.settings.camera,room.cameraState());room.settings.cameraSource='custom';}
                else if(step.type==='sound'&&step.audio?.name){
                    if(playedBefore(step)){const ticket={isPlaying:()=>false,cancel(){}};media.push(ticket);return ticket;}
                    const before=new Set(AudioManager._seBuffers||[]);AudioManager.playSe(step.audio);
                    const buffers=(AudioManager._seBuffers||[]).filter(b=>!before.has(b)),created=Date.now();
                    const ticket={isPlaying:()=>buffers.some(b=>!b.isError?.()&&(b.isReady?.()===false?Date.now()-created<15000:b.isPlaying())),cancel:()=>buffers.forEach(b=>b.stop())};
                    media.push(ticket);return ticket;
                }
                else if(step.type==='animation'&&step.animationId>0){
                    // A battler state's animation still playing from an earlier play of this sequence (held when an action or
                    // a reaction cut the sequence short; P.updateHeldAnimations) goes on instead of starting again.
                    const holder=stateOwner,heldKey=holder?holder.sequenceId+':'+step.id:null,held=heldKey&&roles.user?._rrHeldAnimations?.get(heldKey),before=playedBefore(step);
                    if(held){roles.user._rrHeldAnimations.delete(heldKey);if(held.ticket.isPlaying()){media.push(held.ticket);return held.ticket;}}
                    if(before){const ticket={kind:'animation',targets:[],isPlaying:()=>false,cancel(){}};media.push(ticket);return ticket;}
                    if(root.$dataAnimations&&!root.$dataAnimations[step.animationId]){const ticket={kind:'animation',targets:[],isPlaying:()=>false,cancel(){}};media.push(ticket);return ticket;}
                    const targetsList=chosen.filter(Boolean),tickets=[],flat=[];
                    // As on the battle screen: one effect a target, or one for them all when the animation is set to the centre of the targets
                    // or of the screen. Its flashes and Hide Target act on the sprites the room's figures take their look from (P.mirrorSpriteLook).
                    const record=root.$dataAnimations?.[step.animationId],groups=record&&!record.frames&&record.displayType>0?[targetsList]:targetsList.map(battler=>[battler]);
                    for(const group of groups){
                        const sprites=group.map(battler=>ss?.findTargetSprite(battler)),keys=sprites.map(sprite=>sprite?._reactorRoomKey);
                        const looks=sprites.map(sprite=>{const main=sprite?._mainSprite||sprite;return sprite&&{setBlendColor:color=>main.setBlendColor?.(color),...(main.setHitFlash?{setHitFlash:(flash,owner)=>main.setHitFlash(flash,owner),clearHitFlash:owner=>main.clearHitFlash(owner)}:{}),hide:()=>sprite.hide?.(),show:()=>sprite.show?.()};});
                        const ticket=room&&keys.length&&keys.every(Boolean)?room.playAnimationOn(keys,step.animationId,step.animationTransform,looks):null;
                        if(ticket){ticket.kind='animation';ticket.targets=group;tickets.push(ticket);}else flat.push(...group);
                    }
                    if(flat.length&&root.$gameTemp?.requestAnimation){
                        const before=new Set($gameTemp._animationQueue||[]);$gameTemp.requestAnimation(flat,step.animationId);
                        for(const request of ($gameTemp._animationQueue||[]).filter(r=>!before.has(r))){
                            const created=Date.now(),reqTargets=Array.isArray(request.targets)?request.targets:flat,ticket={kind:'animation',targets:reqTargets,pending:true,sprites:[],transform:{...step.animationTransform},room,
                                isPlaying(){
                                    if(this.pending){
                                        if(root.$gameTemp?._animationQueue&&!root.$gameTemp._animationQueue.includes(request)){this.pending=false;return false;}
                                        if(this.targets.length&&this.targets.every(b=>b?.isDead?.()))return false;
                                        return Date.now()-created<15000;
                                    }
                                    return this.sprites.some(s=>P.isSequenceSpritePlaying(s,ss));
                                },
                                cancel(){this.pending=false;const queue=root.$gameTemp?._animationQueue,i=queue?queue.indexOf(request):-1;if(i>=0){queue.splice(i,1);for(const b of request.targets)b.endAnimation?.();}for(const sprite of this.sprites){if(ss?._animationSprites?.includes(sprite)&&ss.removeAnimation)ss.removeAnimation(sprite);sprite._playing=false;sprite._duration=0;}},
                                // Ended by letting it play out (Sprite_Animation.release); a sheet animation, or one not yet created, is cut.
                                release(){if(this.pending)return this.cancel();for(const sprite of this.sprites){if(typeof sprite.release==='function'&&!sprite.destroyed){sprite.release();continue;}if(ss?._animationSprites?.includes(sprite)&&ss.removeAnimation)ss.removeAnimation(sprite);sprite._playing=false;sprite._duration=0;}}};
                            request._reactorSequenceMedia=ticket;tickets.push(ticket);
                        }
                    }
                    const ticket={kind:'animation',targets:targetsList,heldKey,isPlaying:()=>tickets.some(t=>t.isPlaying()),cancel:()=>tickets.forEach(t=>t.cancel?.()),release:()=>tickets.forEach(t=>t.release?t.release():t.cancel?.())};media.push(ticket);return ticket;
                }
                else if(step.type==='motion')for(const battler of chosen.filter(Boolean)){
                    // A part pose is played by rules made for this step from
                    // where the battler's parts stand now; sheet battlers wait.
                    const sheetMotion=B.spriteMotionName(step),releasing=!B.hasPose(step)&&!step.keepPose&&Object.keys(poseState.get(battler)||{}).length>0,actionName=releasing?'pose:'+step.id:B.motionActionName(step);
                    const sprite=ss.findTargetSprite(battler);sprite?.startMotion?.(sheetMotion==='idle'?'wait':['attack','punch'].includes(sheetMotion)?'thrust':sheetMotion==='run'?'walk':sheetMotion==='cast'?'spell':sheetMotion);if(sprite&&P.graphicFor(battler)){P.requestGraphicMotion(sprite,sheetMotion);if(step.motion==='attack'&&P.graphicFor(battler).showWeapon!==false)battler.performAttack?.();}
                    const aimOf=room?(entry)=>{const who=entry.aim==='user'?subject:(targets[step.targetIndex||0]||targets[0]);const at=ss.findTargetSprite(who)?._reactorRoomPosition;return sprite?._reactorRoomKey&&at?room.aimTurn(sprite._reactorRoomKey,entry.part,at):0;}:null;
                    const posed=B.hasPose(step)?B.partPoseRules(step,poseState.get(battler)||{},aimOf):releasing?B.releasePoseRules(step,poseState.get(battler)||{}):null;if(posed)poseState.set(battler,posed.next);
                    const join=rules=>{if(!posed||!Array.isArray(rules))return;const kept=rules.filter(r=>r.name!==actionName);kept.push(...posed.rules);
                        // A release still plays the motion it names, under the release's own action.
                        if(releasing)kept.push(...B.releaseMotionRules({releases:{[step.id]:step.motion||'idle'},actions:{[step.id]:actionName}},step.id,rules));
                        rules.length=0;rules.push(...kept);};
                    const state=sprite?._reactorBattler;if(state){root.ReactorBattleRoomView.prepareMotions(state);root.ReactorBattleRoomView.libraryRule(state,actionName);join(state.rules);const rule=state.rules?.find(r=>r.trigger==='action'&&r.name.toLowerCase()===actionName?.toLowerCase());state.action=actionName==='idle'?null:P.continuedAction(state.action,rule,rule?.name||actionName,'frame',state.frame);if(actionName==='idle'&&state.binding)state.binding.movingAt=undefined;}
                    const model=room?.models.get(sprite?._reactorRoomKey);if(model){root.ReactorBattleRoomView.libraryRule(model,actionName);join(model.rules);model.action=actionName==='idle'?null:P.continuedAction(model.action,model.rules?.find(r=>r.trigger==='action'&&r.name.toLowerCase()===actionName?.toLowerCase()),actionName,'start',room.frame);if(actionName==='idle'&&model.binding)model.binding.movingAt=undefined;}
                }
                // Weapon and projectile steps never come here: the sequence visuals of extendAdapter draw them.
            },
            pose(positions,frame){
                const posed=new Set();
                for(const [key,logical] of Object.entries(positions)){
                    const p=B.visualPose(logical);
                    if(key==='camera'){if(!stateOnly&&room)Object.assign(room.settings.camera,p);continue;}
                    const sprite=roles[key];if(!sprite||posed.has(sprite))continue;posed.add(sprite);sprite._rrSequenceFacing=p.facing;
                    // One aboard a vehicle keeps its place through the moves of its action (reactor_vehicles_mount.js: no
                    // close-up attack is offered there, and a driver whose vehicle acts stays at the controls).
                    if(room){const home=P.heldInPlace?.(sprite._battler)?homes[key]:null;sprite._reactorRoomPosition=home?{...sprite._reactorRoomPosition,...p,x:home.x,y:home.y,z:home.z||0}:{...sprite._reactorRoomPosition,...p};}
                    else{sprite._offsetX=p.x*48-sprite._homeX;sprite._offsetY=(p.y-p.z)*48-sprite._homeY;sprite.x=p.x*48;sprite.y=(p.y-p.z)*48;const old=saved.get(sprite);sprite.rotation=(old.rotation||0)+(old.model?0:(p.rotateZ||0)*Math.PI/180);if(old.model){old.model.rotation.set(old.modelRotation.x+(p.rotateX||0)*Math.PI/180,old.modelRotation.y+(p.rotateY||0)*Math.PI/180,old.modelRotation.z+(p.rotateZ||0)*Math.PI/180);old.model.scale.set(old.modelScale.x*(p.scaleX??1),old.modelScale.y*(p.scaleY??1),old.modelScale.z*(p.scaleZ??1));}const initialFacing=B.facingToward(homes[key],(key==='user'?homes.target:homes.user)||homes[key]),turn=!P.usesSheet(sprite)&&p.facing!==undefined&&Math.sign(p.facing)!==Math.sign(initialFacing)?-1:1;sprite.scale?.set(old.scaleX*turn*(p.scale??1)*(old.model?1:(p.scaleX??1)),old.scaleY*(p.scale??1)*(old.model?1:(p.scaleY??1)));}
                }
            },
            resolveNext(){if(manager._targets.length)manager.invokeAction(subject,manager._targets.shift());adapter.pendingImpact=manager._targets.length>0;},
            cleanup(cancelled){
                // A battler state's sequence cut short (an action, a reaction, a change of motion) does not cut its animations:
                // one the state's own record plays is held while the state lasts (P.updateHeldAnimations), any other plays out.
                // The battle's end (P.cancelStates with cut) still cuts them.
                if(cancelled)for(const ticket of media){
                    if(!stateOnly||adapter.cut||ticket.kind!=='animation'||!ticket.isPlaying()){ticket.cancel?.();continue;}
                    const owner=roles.user,holder=manager._rrStateOwner;
                    if(owner&&holder?.stateId>0&&ticket.heldKey){
                        const held=owner._rrHeldAnimations||(owner._rrHeldAnimations=new Map()),prior=held.get(ticket.heldKey);
                        if(prior&&prior.ticket!==ticket)P.releaseTicket(prior.ticket);
                        held.set(ticket.heldKey,{ticket,stateId:holder.stateId});continue;
                    }
                    P.releaseTicket(ticket);
                }
                if(cancelled&&stateOnly&&!adapter.cut&&stateOwner?.stateId>0&&roles.user&&(started.size||resumed?.size))
                    roles.user._rrStateResume={stateId:stateOwner.stateId,sequenceId:stateOwner.sequenceId,steps:new Set([...(resumed||[]),...started])};
                if(!stateOnly)room?.endCinematicAction?.();
                for(const [sprite,old] of saved){if(old.model){old.model.rotation.copy(old.modelRotation);old.model.scale.copy(old.modelScale);}delete sprite._rrSequenceFacing;sprite.rotation=old.rotation;sprite.scale?.set(old.scaleX,old.scaleY);Object.assign(sprite,{x:old.x,y:old.y,_offsetX:old.offsetX,_offsetY:old.offsetY});if(room){const role=Object.keys(roles).find(k=>roles[k]===sprite);sprite._reactorRoomPosition={...homes[role],...(old.room?{x:old.room.x,y:old.room.y}:{})};}}// A home moved by Set Home Position lasts for the sequence, as in a flat battle.
                if(!stateOnly&&room&&camera){Object.assign(room.settings.camera,camera);room.settings.cameraSource=cameraSource;}
                // An idle or stance sequence that ends (to start again, or for a state that plays the same sequence) keeps a
                // looping motion playing (P.keepsLoop), so the next run goes on from where it is: let go for that one frame,
                // the stance began again from its first, a jolt every second or two (Fleagus's Fighting stance, 2026-12-13).
                // The state update lets it go when nothing plays for the battler next (P.updateStateMotions).
                for(const sprite of saved.keys()){sprite.refreshMotion?.();const keep=stateOnly;
                    if(sprite._reactorBattler){const b=sprite._reactorBattler;if(!(keep&&P.keepsLoop(b,b.action))){b.action=null;const binding=b.binding;if(binding){binding.latch={};binding.angles={};}}else sprite._rrKeptLoop=true;}
                    const model=room?.models.get(sprite._reactorRoomKey);if(model){if(!(keep&&P.keepsLoop(model,model.action))){model.action=null;if(model.binding){model.binding.latch={};model.binding.angles={};}}else sprite._rrKeptLoop=true;}}
            }
        };adapter.owns=sprite=>saved.has(sprite);return P.extendAdapter(adapter,{manager,subject,targets,ss,room,roles,homes,saved,stateOnly});
    };
    /**
     * The action a motion step gives a model: a motion that loops (its rule repeats), asked for again while it plays,
     * goes on from where it is. An idle or stance sequence starts over each time it ends, and each start played its
     * motion again from the first frame: Fleagus's Fighting stance jolted back every second (7.3° in a frame against
     * 0.7°, owner, 2026-12-13). A motion that plays once starts over, as an attack swung twice does.
     */
    /** Whether a model's current action is a looping motion (its rule repeats), kept between runs of a state sequence. */
    P.keepsLoop=function(record,action){return !!(action&&record?.rules?.find(r=>r.trigger==='action'&&r.name===action.name)?.repeat);};
    /** A looping motion kept between runs of a state sequence, let go: the battler's state changed, or an action takes it. */
    P.releaseKeptLoop=function(sprite,room){
        if(!sprite._rrKeptLoop)return;delete sprite._rrKeptLoop;
        if(sprite._reactorBattler)sprite._reactorBattler.action=null;
        const model=room?.models.get(sprite._reactorRoomKey);if(model)model.action=null;
    };
    P.continuedAction=function(current,rule,name,key,frame){
        if(current&&current.name===name&&rule?.repeat)return current;
        return {name,[key]:frame};
    };
    P.sequenceVisuals=function({ss,room,subject,manager,targets,stateOnly}){
        const prefix='extra:sequence:'+(P._visualSerial=(P._visualSerial||0)+1)+':',held=new Map(),flights=[];let serial=0,time=0,closed=false,approachUntil=-1,barrageUntil=-1;
        const point=(sprite,step,height)=>{
            if(!sprite)return null;
            const p=room?{...sprite._reactorRoomPosition}:{x:sprite.x/48,y:sprite.y/48,z:0,facing:P.spriteYaw(sprite,targets[0])};
            if(room){
                // A shot from a hand that holds a weapon model leaves the weapon's tip, the step's offsets on top.
                if(step.type==='projectile'&&['rightHand','leftHand'].includes(step.attachment)&&!step.bone){const heldEntry=held.get(sprite);const tip=heldEntry?.model&&heldEntry.step?.attachment===step.attachment?room.heldTipPoint(heldEntry.key):null;if(tip){const f=(p.facing||0)*Math.PI/180,dx=Math.sin(f),dy=Math.cos(f);return {x:tip.x+dx*(step.x||0)-dy*(step.y||0),y:tip.y+dy*(step.x||0)+dx*(step.y||0),z:tip.z+(step.z||0)};}}
                return room.attachmentPoint(sprite._reactorRoomKey,{...step,z:step.attachment&&step.attachment!=='offset'?(step.z||0):height??step.z},p);
            }
            const main=sprite._mainSprite||sprite,model=sprite._reactorBattler,world=root.ReactorBattleRoomView?.attachmentWorld(model,step.attachment,step.bone);
            if(world&&model.camera){
                const projected=world.project(model.camera),size=model.size||main._frame?.width||48;
                const local={x:(projected.x+1)*size/2-(main.anchor?.x??.5)*size,y:(1-projected.y)*size/2-(main.anchor?.y??1)*size};
                if(main.toGlobal&&ss._battleField.toLocal){const screen=ss._battleField.toLocal(main.toGlobal(local));return {x:screen.x/48+(step.x||0)*Math.sign(p.facing||1),y:screen.y/48+(step.y||0),z:step.z||0};}
                return {x:p.x+local.x*(sprite.scale?.x||1)/48+(step.x||0)*Math.sign(p.facing||1),y:p.y+local.y*(sprite.scale?.y||1)/48+(step.y||0),z:step.z||0};
            }
            const width=(main._frame?.width||48)*Math.abs(sprite.scale?.x||1)*(main!==sprite?Math.abs(main.scale?.x||1):1)/48,heightPx=(main._frame?.height||96)*Math.abs(sprite.scale?.y||1)*(main!==sprite?Math.abs(main.scale?.y||1):1)/48;
            if(main!==sprite){p.x+=(main.x||0)*(sprite.scale?.x||1)/48;p.y+=(main.y||0)*(sprite.scale?.y||1)/48;}
            return B.attachmentPoint(p,{...step,z:step.attachment&&step.attachment!=='offset'?(step.z||0):height??step.z},width,heightPx);
        };
        const destroy=entry=>{entry.animation?.cancel?.();room?.remove(entry.key);if(!entry.graphic)return;entry.graphic.removeFromParent();entry.graphic.destroy();if(entry.owned)entry.graphic.bitmap.destroy();};
        // An animation projectile plays its animation on the carrier: in a room, anchored to the flying billboard; flat, as an animation sprite whose target is the carrier sprite.
        const flightAnimation=entry=>{
            const id=entry.step.animationId,data=root.$dataAnimations?.[id];if(!(id>0)||!data)return null;
            if(room)return room.playAnimation(entry.key,id,{})||null;
            const Kind=data.frames?root.Sprite_AnimationMV:root.Sprite_Animation;if(!Kind||!entry.graphic||!ss._effectsContainer)return null;
            const sprite=new Kind();sprite.targetObjects=[];sprite.setup([entry.graphic],data,false,0,null);ss._effectsContainer.addChild(sprite);ss._animationSprites.push(sprite);
            return {cancel(){if(ss._animationSprites?.includes(sprite))ss.removeAnimation(sprite);}};
        };
        const make=(step,battler)=>{
            let bitmap,owned=false,rect;
            if(room&&['weapon','projectile'].includes(step.type)&&step.weaponGraphic!=='sheet'&&root.Reactor3D?.databaseModelSpec){
                // A held or thrown thing bound to a 3D model is shown as that model.
                const source=step.iconSource||(step.type==='projectile'?'color':'weapon');let spec=null;
                if(source==='weapon'){const weapon=(battler?.weapons?.()||[])[Math.max(0,(step.equipIndex||1)-1)];spec=weapon&&root.Reactor3D.databaseModelSpec('weapons',weapon.id);}
                else if(source==='action'){const item=manager._action?.item?.();spec=item&&root.Reactor3D.databaseModelSpec(DataManager.isSkill(item)?'skills':'items',item.id);}
                else if(source==='model'&&step.model?.name)spec=root.Reactor3D.normalizeModelSpec(step.model);
                if(spec){const key=prefix+(serial++);room.addModel(key,spec,{x:0,y:0,z:0});return {key,model:true,step};}
            }
            if(step.weaponGraphic==='sheet'){
                const id=Math.max(1,step.weaponImageId||1),index=(id-1)%12;bitmap=ImageManager.loadSystem('Weapons'+Math.ceil(id/12));rect={x:(Math.floor(index/6)*3+Math.max(0,Math.min(2,(step.weaponFrame||1)-1)))*96,y:index%6*64,width:96,height:64};
            }else if(step.iconSource==='picture')bitmap=ImageManager.loadPicture(step.name);
            // A model with no room to stand in, and an animation's carrier, fly as a dot (the carrier's is clear).
            else if(step.type==='projectile'&&(!step.iconSource||['color','model','animation'].includes(step.iconSource))){const size=step.iconSource==='animation'?2:step.size||8;bitmap=new Bitmap(size,size);if(step.iconSource!=='animation')bitmap.fillAll(step.color||'#ffcc55');owned=true;}
            else{bitmap=ImageManager.loadSystem('IconSet');const size=ImageManager.iconWidth||32,index=B.visualIcon(step,step.sourceRole==='user'?subject:battler,manager._action?.item?.());rect={x:index%16*size,y:Math.floor(index/16)*size,width:size,height:size};}
            const graphic=new Sprite(bitmap);if(rect)graphic.setFrame(rect.x,rect.y,rect.width,rect.height);graphic.anchor.set(step.gripX??.5,step.gripY??.5);
            // A held picture drawn "behind" its holder goes just under that battler's sprite; otherwise it is above every battler, as the field's extras are.
            const holder=step.type==='weapon'&&step.layer==='behind'?ss.findTargetSprite(battler):null;
            if(holder&&holder.parent===ss._battleField)ss._battleField.addChildAt(graphic,ss._battleField.getChildIndex(holder));else ss._battleField.addChild(graphic);
            return {key:prefix+(serial++),graphic,rect,owned,step};
        };
        const draw=(entry,p0,rotation,visible=true)=>{let p=p0;
            // A carried weapon put away while its battler's own sequence holds one (P.updateCarried) stays unseen:
            // drawn here again, it stood beside the one fired (owner, 2026-12-16: two rifles).
            if(entry.putAway)visible=false;
            const {graphic}=entry,step=entry.now||entry.step;
            if(entry.model){
                // The thing points where its holder faces: an authored front
                // face turns to the facing itself, a model without one keeps
                // the long-axis assumption of +90. Tilt tips it, Turn and Roll
                // finish the pose, all about its grip.
                const owner=entry.owner?._reactorRoomPosition,record=room?.models.get(entry.key);if(!p||!record)return;
                const ownerKey=entry.owner?._reactorRoomKey,targetSprite=ss.findTargetSprite(targets[0]),targetRecord=room.models.get(targetSprite?._reactorRoomKey),at=targetSprite?._reactorRoomPosition?{...targetSprite._reactorRoomPosition,height:.6*room.modelHeight(targetSprite._reactorRoomKey)}:null;
                const placement={...B.heldPlacement(p,owner?.facing||0,{...step,rotation},record.spec),visible};
                // Only a thing held in a hand rides the hand; a model in flight goes where the flight says.
                if(step.type==='weapon'&&ownerKey&&entry.owner._reactorRoomPosition){const held=room.holdHeld(ownerKey,entry.key,step,entry.owner._reactorRoomPosition,at,placement);if(held)p=held;}
                else room.place(entry.key,placement);
                if(record.object)record.object.visible=visible;entry.point={...p};return;
            }
            if(!p||graphic.bitmap.isReady?.()===false){graphic.visible=false;return;}
            const rect=entry.rect||{x:0,y:0,width:graphic.bitmap.width,height:graphic.bitmap.height};if(!rect.width||!rect.height)return;
            if(room){room.sequenceBillboard(entry.key,graphic.bitmap.canvas,rect,p,{...step,rotation,visible,ownerKey:entry.owner?._reactorRoomKey||null});graphic.visible=false;}
            else{graphic.x=p.x*48;graphic.y=(p.y-(p.z||0))*48;graphic.rotation=rotation*Math.PI/180;graphic.scale.set(step.scale??1);graphic.visible=visible;}
            entry.point={...p};
        };
        const update=()=>{
            if(closed)return;
            for(const entry of held.values()){
                const tw=entry.tween;if(tw){const t=Math.min(1,(time-tw.start)/Math.max(1,tw.duration));entry.now={...entry.step,...B.heldPose(tw.from,tw.to,B.ease(t,tw.easing))};if(t>=1){entry.step=entry.now;delete entry.tween;}}
                const now=entry.now||entry.step;draw(entry,point(entry.owner,now),(now.rotation||0));
            }
            for(const entry of flights){
                entry.from||=point(entry.owner,entry.step,entry.step.startHeight??1);
                const to=point(entry.target,{attachment:'offset',x:0,y:0,z:entry.step.endHeight??1},entry.step.endHeight??1),t=Math.min(1,Math.max(0,(time-entry.start)/Math.max(1,entry.step.duration)));
                if(entry.from&&to)draw(entry,B.flightPoint(entry.from,to,t,entry.step.arc||0,entry.step.flight==='return'),(entry.step.rotation||0)+(time-entry.start)*(entry.step.spin||0),t<1);entry.live=!!(entry.from&&to&&t<1);
                if(entry.from&&to&&entry.step.iconSource==='animation'&&entry.animation===undefined&&t<1)entry.animation=flightAnimation(entry);
            }
            reportFocus();
        };
        // Where the action is this frame, for the cinematic camera: a projectile
        // in flight with its target, the user and the target it runs at (or
        // stands beside), the targets at the hit with the user when adjacent,
        // else the user. The room glides its shot after these points.
        // Only an action's own sequence says where the action is: a battler's idle or reaction sequence (`stateOnly`) runs
        // beside it, and told the hit shot it was at that battler, who had no targets: Fleagus, given a ready stance for his
        // idle, was framed as the one hit when he attacked the Psychronic (owner, 2026-12-13).
        const reportFocus=()=>{
            if(!room?.cinematicShot||closed||stateOnly)return;
            const at=(sprite,weight)=>{const p=sprite?._reactorRoomPosition;return p?{x:p.x,y:p.y,z:p.z||0,weight,key:sprite._reactorRoomKey}:null;};
            const user=ss.findTargetSprite(subject),near=(a,b)=>a&&b&&Math.hypot(a.x-b.x,a.y-b.y)<=4;
            // Offsets swing the eye round from straight behind the user: 35 rides a shot, 90 is side-on for a run, 70 sees the hit land.
            const live=flights.filter(f=>f.live&&f.point);let points=[],yawOffset,kind;
            // A fallen enemy is gone from the room; the shot stays with whoever is left.
            const u=at(user,1),ts=[...new Set(targets)].filter(b=>!(b.isDead?.()&&b.isEnemy?.())).map(b=>at(ss.findTargetSprite(b),1)).filter(Boolean);
            if(live.length>1)barrageUntil=time+24;
            // Once a hit has landed the shot is of those hit (and the user beside them), whatever is still in the air:
            // following the next shot out of the shooter's hands swung the camera back and forth between hits.
            // Targets standing apart (a shot at two enemies across the room) are not squeezed into one picture: the
            // eye stood beside the nearer one, which filled half the screen. The hit shot is of the first target then.
            if(room.cinematicShot.phase==='impact'){const spread=ts.some(a=>ts.some(b=>Math.hypot(a.x-b.x,a.y-b.y)>8));points=spread?[ts[0]]:ts.length?ts:u?[u]:[];if(u&&points.some(t=>near(t,u)))points.push(u);yawOffset=70;kind='impact';}
            // The runner is the picture, with room ahead of it toward whoever it runs at.
            else if(time<approachUntil&&!live.length&&u&&ts[0]){points=[{...u,weight:4},ts[0]];yawOffset=90;kind='run';}
            // Before the hit, the actor and whoever it aims at, held as one shot through the wind-up and every shot
            // fired (the room's own over-the-shoulder shot comes first where it fits). A shot in the air crosses
            // that picture: the camera does not ride it. It rode each shot at four to five tiles a frame, and the
            // actor's shot before the firing held the actor alone, so the firing itself moved the camera.
            else{
                const aimed=[...new Set([...ts,...live.map(f=>at(f.target,1)).filter(Boolean)].map(p=>p.key))].map(key=>[...ts,...live.map(f=>at(f.target,1))].find(p=>p&&p.key===key)).filter(p=>p&&(!u||p.key!==u.key));
                // After a run, the two-shot keeps the run's side-on angle: turned to 45 it swung the camera as the runner arrived.
                points=u?[{...u,weight:2},...aimed]:aimed;yawOffset=approachUntil>=0?90:45;
                kind=live.length>1||time<barrageUntil?'barrage':live.length?'flight':'actor';
            }
            room.setCinematicFocus(points,{yawOffset,kind,whole:kind!=='impact'});
        };
        (ss._rrSequenceVisualUpdates||=new Set()).add(update);if(room)(room.sequenceVisualUpdates||=new Set()).add(update);
        return {held,flights,point,
            cue(step,start,chosen,destinations){
                if(step.type==='move'&&room&&(step.role||'user')==='user'&&['target','approach'].includes(step.anchor))approachUntil=start+(step.duration||0);
                if(!['weapon','projectile'].includes(step.type))return false;time=start;
                if(step.type==='weapon')for(const battler of chosen){const owner=ss.findTargetSprite(battler);if(!owner)continue;const old=held.get(owner),mode=B.weaponMode(step);
                    if(mode==='move'){if(old)old.tween={from:B.heldPose(old.now||old.step,old.now||old.step,1),to:B.heldPose(step,step,1),start,duration:step.duration,easing:step.easing};continue;}
                    if(old){destroy(old);held.delete(owner);}if(mode!=='hide')held.set(owner,{...make(step,battler),owner});}
                else{
                    const dest=step.destination||'target',recipients=destinations||(dest==='user'?[subject]:dest==='allTargets'?[...new Set(targets)]:dest==='subject'?[subject]:[targets[step.targetIndex||0]]);
                    for(const battler of chosen)for(const target of recipients){const owner=ss.findTargetSprite(battler),targetSprite=ss.findTargetSprite(target);if(owner&&targetSprite)flights.push({...make(step,battler),owner,target:targetSprite,start});}
                }return true;
            },
            pose(frame){time=frame;update();},
            cleanup(){closed=true;ss._rrSequenceVisualUpdates?.delete(update);room?.sequenceVisualUpdates?.delete(update);for(const entry of [...held.values(),...flights])destroy(entry);held.clear();flights.length=0;}
        };
    };
    // A sequence's script: a condition, a formula or a Run Script step, with the user and a target in reach.
    P.evalSequence=(code,subject,target,action,statement=false)=>Function('user','subject','target','a','b','v','action','item',statement?String(code):'return ('+String(code)+');')(subject,subject,target,subject,target,root.$gameVariables?._data||[],action,action?.item?.());
    // The steps that change game data, audio or the screen play the same
    // wherever a sequence runs: the battle scene and a battle on the map
    // (reactor_fight_stage.js) both hand them here. `env`: the battlers the
    // step chose, the user, `number` (a step value as a number), `feedback`
    // (shows a battler's result), `audioSaved` (kept across the run's steps).
    // Answers null when the step is not one of them, else {ticket} with what
    // the sequence waits on, if anything.
    P.gameCue=function(step,env){
        const {chosen,subject,number,audioSaved}=env;
        if(step.type==='event'){
            // A common event since removed from the Database: the step is passed over (the throw cancelled the whole action, and its hit never landed).
            const event=root.$dataCommonEvents?.[step.eventId];if(!event){console.warn('Action sequence: common event #'+step.eventId+' does not exist; the step is skipped.');return {};}
            const interpreter=new Game_Interpreter();interpreter.setup(event.list);let ticks=0;
            return {ticket:{blocking:true,isPlaying(){if(++ticks>18000)throw Error('Sequence common event exceeded five minutes.');interpreter.update();return interpreter.isRunning();},cancel(){interpreter.clear();}}};
        }
        if(['hp','mp','tp','buff','state','kill'].includes(step.type)){
            for(const battler of chosen){battler.clearResult?.();
                // The fallen are left as they are unless the step asks for them (its filter): a Change HP that mends, aimed at
                // a whole side, brought the dead back, where the event command refuses a dead target.
                const fallen=!!battler.isDead?.();
                if(fallen&&['hp','mp','tp'].includes(step.type)&&step.filter!=='dead')continue;
                if(['hp','mp','tp'].includes(step.type)){const max=step.type==='hp'?battler.mhp:step.type==='mp'?battler.mmp:battler.maxTp();const value=number(step.amount,battler)*(step.percent==='percent'?max/100:1);battler['gain'+step.type.toUpperCase().replace('HP','Hp').replace('MP','Mp').replace('TP','Tp')](Math.round(value));}
                if(step.type==='state')battler[step.operation==='remove'?'removeState':'addState'](step.stateId);
                if(step.type==='buff'){const id=['mhp','mmp','atk','def','mat','mdf','agi','luk'].indexOf(step.param);battler[step.operation==='increase'?'addBuff':step.operation==='decrease'?'addDebuff':'removeBuff'](id,step.turns);}
                if(step.type==='kill')battler.addState(battler.deathStateId());
                // One the step felled falls as one felled by a blow does, on the battle screen: it was dead (the battle was
                // won, the rewards counted it) and still stood there, with no collapse and no sound.
                if(!fallen&&battler.isDead?.()&&root.$gameParty?.inBattle?.())battler.performCollapse?.();
                if(step.show==='show')env.feedback?.(battler);
            }return {};
        }
        if(step.type==='item'){const amount=number(step.amount);if(step.kind==='gold')$gameParty.gainGold(amount);else $gameParty.gainItem(({items:root.$dataItems,weapons:root.$dataWeapons,armors:root.$dataArmors})[step.kind]?.[step.itemId],amount);return {};}
        if(step.type==='switch'){$gameSwitches.setValue(step.switchId,step.operation==='toggle'?!$gameSwitches.value(step.switchId):step.operation==='on');return {};}
        if(step.type==='variable'){const a=$gameVariables.value(step.variableId),b=number(step.amount),v={set:()=>b,add:()=>a+b,subtract:()=>a-b,multiply:()=>a*b,divide:()=>b?a/b:0,modulo:()=>b?a%b:0}[step.operation]();$gameVariables.setValue(step.variableId,v);return {};}
        if(['bgm','bgs','se'].includes(step.type)){
            const suffix=step.type==='bgm'?'Bgm':step.type==='bgs'?'Bgs':'Se',op=step.operation;
            if(op==='play')AudioManager['play'+suffix]({name:step.name,volume:step.volume,pitch:step.pitch,pan:step.pan});
            else if(op==='system')SoundManager.playSystemSound(step.soundId);
            else if(op==='save')audioSaved[suffix]=AudioManager['save'+suffix]?.();
            else if(op==='resume'&&audioSaved[suffix])AudioManager['replay'+suffix]?.(audioSaved[suffix]);
            else if(op==='fadeIn'||op==='fadeOut')AudioManager[op+suffix]?.(step.fade/60);
            else if(op==='stop')AudioManager['stop'+suffix]?.();return {};
        }
        // The step stores the name without its extension, as the Play Movie command does.
        if(step.type==='movie'){Video.play('movies/'+step.name+Game_Interpreter.prototype.videoFileExt(step.name));return {ticket:{blocking:true,isPlaying:()=>Video.isPlaying(),cancel:()=>Video._element?.pause()}};}
        if(step.type==='flash'){$gameScreen.startFlash([step.red,step.green,step.blue,step.alpha],step.duration);return {};}
        if(step.type==='shake'){$gameScreen.startShake(step.power,step.speed,step.duration);return {};}
        return null;
    };
    P.extendAdapter=function(adapter,env){
        const {manager,subject,targets,ss,room,roles,homes,saved,stateOnly=false}=env;
        const visuals=P.sequenceVisuals(env);adapter.visuals=visuals;
        const original={cue:adapter.cue,pose:adapter.pose,cleanup:adapter.cleanup},effects=[],layers=new Map(),restore=[],audioSaved={};
        let selected=[],impactQueue=[],frame=0,formula=null,elements=null,rate=100;
        const action=manager._action,log=manager._logWindow||root.SceneManager?._scene?._logWindow;
        const all=()=>[...new Set([subject,...targets,...(root.$gameParty?.battleMembers?.()||[]),...(root.$gameTroop?.members?.()||[])])];
        const choose=step=>B.selectTargets(step,{user:subject,subject:step.callRole?B.selectTargets({role:step.callRole,filter:step.callFilter},{user:subject,targets,actors:root.$gameParty?.battleMembers?.(),enemies:root.$gameTroop?.members?.(),friends:subject.friendsUnit?.().members(),opponents:subject.opponentsUnit?.().members()})[0]:subject,subjects:step.callRole?B.selectTargets({role:step.callRole,filter:step.callFilter},{user:subject,targets,actors:root.$gameParty?.battleMembers?.(),enemies:root.$gameTroop?.members?.(),friends:subject.friendsUnit?.().members(),opponents:subject.opponentsUnit?.().members()}):[subject],targets,selected,
            actors:root.$gameParty?.battleMembers?.(),enemies:root.$gameTroop?.members?.(),friends:subject.friendsUnit?.().members(),opponents:subject.opponentsUnit?.().members(),moved:b=>ss.findTargetSprite(b)?.isMoving?.()});
        const expression=(code,target=selected[0]||targets[0],statement=false)=>P.evalSequence(code,subject,target,action,statement);
        adapter.condition=code=>{try{return !!expression(code);}catch(error){P.warn('Sequence condition: '+error.message);return false;}};
        const number=(value,target)=>{const n=typeof value==='number'?value:Number(expression(value??'0',target));if(!Number.isFinite(n))throw Error('Sequence expression must return a finite number.');return n;};
        const capture=sprite=>{
            if(!sprite)return null;
            if(!saved.has(sprite))saved.set(sprite,{x:sprite.x,y:sprite.y,offsetX:sprite._offsetX,offsetY:sprite._offsetY,rotation:sprite.rotation,scaleX:sprite.scale?.x??1,scaleY:sprite.scale?.y??1,room:room&&sprite._reactorRoomPosition?{...sprite._reactorRoomPosition}:null});
            if(!spriteKeys.has(sprite)){const key='extraBattler'+spriteKeys.size;spriteKeys.set(sprite,key);roles[key]=sprite;homes[key]=room?{...sprite._reactorRoomPosition}:{x:sprite.x/48,y:sprite.y/48,z:0};}
            if(!appearance.has(sprite))appearance.set(sprite,{pose:sprite._rrHeldPose,motion:sprite._rrGraphicMotion,homeX:sprite._homeX,homeY:sprite._homeY});
            return spriteKeys.get(sprite);
        };
        // What a battler looked like before any sequence changed it. Two can hold one battler at a time (a state's own sequence and
        // the action's), and the first to start need not be the last to end: whoever leaves hands its value to the next one on.
        const looks=P._looks||(P._looks=new WeakMap());
        const hold=(sprite,key,read)=>{
            let held=looks.get(sprite);if(!held)looks.set(sprite,held={});const list=held[key]||=[];
            if(!list.some(e=>e.adapter===adapter))list.push({adapter,value:read()});
        };
        const release=(sprite,key)=>{
            const list=looks.get(sprite)?.[key],at=list?list.findIndex(e=>e.adapter===adapter):-1;if(at<0)return undefined;
            const [own]=list.splice(at,1);if(at<list.length){list[at].value=own.value;return undefined;}return own.value;
        };
        const appearance=new Map(),spriteKeys=new Map();for(const [key,sprite] of Object.entries(roles))if(sprite&&!spriteKeys.has(sprite))spriteKeys.set(sprite,key);
        const tween=(sprite,key,to,duration,start,apply,from)=>{effects.push({sprite,key,from,to,start,end:start+duration,apply});};
        const liftHeight=(effect,at)=>{const t=Math.min(1,Math.max(0,(at-effect.start)/Math.max(1,effect.end-effect.start)));return effect.kind==='jump'?effect.from+(t>=1?0:Math.sin(Math.PI*t)*effect.height):effect.kind==='leap'?effect.from+effect.height*(1-(1-t)*(1-t)):effect.kind==='float'?effect.from+effect.height*t:effect.from+(effect.height-effect.from)*t;};
        const layerPrefix='extra:sequence-layer:'+(P._layerSerial=(P._layerSerial||0)+1)+':';
        const destroyLayer=(key,owners=[])=>{const entry=layers.get(key)||owners.map(o=>o?._rrLayers?.get(key)).find(Boolean);if(entry){if(entry.roomKey)room?.remove(entry.roomKey);entry.graphic.removeFromParent();entry.graphic.destroy();layers.delete(key);entry.owner?._rrLayers?.delete(key);}};
        const pending=()=>({blocking:true,isPlaying:()=>adapter.pendingImpact});
        const damageCall=target=>{
            const methods={};
            const override=(key,fn)=>{methods[key]={own:Object.hasOwn(action,key),value:action[key]};action[key]=fn;};
            if(action){
                // A secondary damage channel keeps its own formula; the sequence's replaces the primary's only.
                if(formula!==null)override('evalDamageFormula',function(target){if(this._rrDamageChannel==='secondary')return methods.evalDamageFormula.value.call(this,target);const sign=[3,4].includes(this.item().damage.type)?-1:1;return Math.max(0,number(formula,target))*sign;});
                if(elements)override('calcElementRate',target=>Math.max(...elements.map(id=>target.elementRate(id))));
                if(rate!==100){const make=action.makeDamageValue;override('makeDamageValue',function(...args){return Math.round(make.apply(this,args)*rate/100);});}
            }
            const alive=typeof target?.isAlive==='function'&&target.isAlive();
            try{manager.invokeAction(subject,target);}finally{for(const [key,entry] of Object.entries(methods)){if(entry.own)action[key]=entry.value;else delete action[key];}}
            if(alive&&typeof target.isDead==='function'&&target.isDead())killed=true;
        };
        // Every battler the action was aimed at is down, and a hit of this sequence did it: the hits it has left have
        // nobody to land on (ReactorBattleData.Player leaves out the rest of its attack). A sequence that authors its
        // own hits only: one hit with the skill's repeats has no later shot. (Max Triton's three-round burst went on
        // firing at an enemy its first round had killed, owner 2026-11-13.)
        let killed=false;
        adapter.spent=()=>killed&&adapter.hitPolicy==='authored'&&targets.length>0&&targets.every(b=>typeof b?.isDead==='function'&&b.isDead());
        // An impact lands on every distinct battler in its queue on the same frame, their popups and
        // reactions together ahead of the log's lines; a battler listed again (a repeat) waits for the next wave.
        adapter.resolveNext=()=>{
            if(impactQueue.length){
                const wave=[],rest=[];for(const target of impactQueue)(wave.includes(target)?rest:wave).push(target);
                impactQueue=rest;
                const methods=log?._methods,before=Array.isArray(methods)?methods.length:-1;
                for(const target of wave)damageCall(target);
                if(wave.length>1&&before>=0&&log._methods===methods)P.gatherResultDisplay(methods,before);
            }
            adapter.pendingImpact=impactQueue.length>0;
        };
        adapter.cue=(raw,start)=>{
            frame=start;const step={...B.commandDefaults(raw.type),...raw},chosen=choose(step),sprites=chosen.map(b=>ss?.findTargetSprite(b)).filter(Boolean);
            for(const sprite of sprites)capture(sprite);
            raw._roles=sprites.map(s=>spriteKeys.get(s));raw._chosen=chosen;
            if(visuals.cue(step,start,chosen,step.type==='projectile'?choose({role:step.destination||'target',targetIndex:step.targetIndex,callRole:step.callRole,callFilter:step.callFilter}):null))return;
            if(['move','camera','direction'].includes(step.type)){const target=ss?.findTargetSprite(step.direction==='opponents'?subject.opponentsUnit?.().members()?.[0]:selected[0]||targets[0]);if(target){raw._target=room?{...target._reactorRoomPosition}:{x:target.x/48,y:target.y/48,z:0};
                // Its body, as the adapter's homes carry it (B.moveGoal): how far it reaches back toward the user where the user stands now.
                const record=room?.models.get(target._reactorRoomKey),from=ss?.findTargetSprite(subject)?._reactorRoomPosition;
                if(record?.object&&room.boxOf&&from&&root.THREE){const box=room.boxOf(record);if(box&&!box.isEmpty())raw._target.reach=P.reachAlong(box,from,raw._target);}}}
            if(step.type==='impact'){
                rate=number(step.rate??100);
                if(adapter.hitPolicy==='authored'){impactQueue=chosen.slice();manager._targets=[];}
                else impactQueue=manager._targets.splice(0);
                adapter.pendingImpact=impactQueue.length>0;adapter.resolveNext();return pending();
            }
            if(step.type==='target'){selected=step.operation==='clear'?[]:chosen;return;}
            if(step.type==='clearTargets'){manager._targets=[];impactQueue=[];adapter.pendingImpact=false;return;}
            if(step.type==='formula'){formula=step.operation==='clear'?null:step.formula;return;}
            if(step.type==='element'){elements=step.operation==='clear'?null:String(step.elements).split(',').map(Number).filter(n=>Number.isInteger(n)&&n>=0);if(elements&&!elements.length)throw Error('Select at least one damage element.');return;}
            if(step.type==='eval'){expression(step.code,chosen[0],true);return;}
            // Game data, audio and the screen: the steps shared with a battle on the map.
            const shared=P.gameCue(step,{chosen,subject,number,audioSaved,feedback:battler=>{battler.startDamagePopup?.();log?.displayActionResults?.(subject,battler);}});if(shared)return shared.ticket;
            if(step.type==='battlestatus'||step.type==='battlelog'){
                const window=step.type==='battlelog'?log:SceneManager._scene?._statusWindow;if(!window)return;
                const visible=window.visible;restore.push(()=>window.visible=visible);
                if(step.operation==='text')window.addText?.(step.text);else if(step.operation==='clear')window.clear?.();else {window.visible=step.operation==='show';
                    // The scene sets the log's visibility afresh every frame: the step's choice is kept on the scene for it to honour (a hidden log was back the next frame).
                    const scene=SceneManager._scene;if(step.type==='battlelog'&&scene){const held=scene._rrLogHidden;restore.push(()=>{scene._rrLogHidden=held;});scene._rrLogHidden=step.operation!=='show';}}return;
            }
            if(step.type==='battleback'){
                const a=ss._back1Sprite,b=ss._back2Sprite;if(!a||!b)return;
                if(!adapter._battleback){adapter._battleback=[a.bitmap,b.bitmap];restore.push(()=>{[a.bitmap,b.bitmap]=adapter._battleback;});}
                if(step.operation==='save')adapter._savedBattleback=[a.bitmap,b.bitmap];
                else if(step.operation==='restore')[a.bitmap,b.bitmap]=adapter._savedBattleback||adapter._battleback;
                else{a.bitmap=ImageManager.loadBattleback1(step.floor);b.bitmap=ImageManager.loadBattleback2(step.background);}return;
            }
            if(step.type==='tint'&&step.space!=='battler'){
                if(step.space==='screen'){const old=$gameScreen.tone().slice();restore.push(()=>$gameScreen.startTint(old,0));$gameScreen.startTint([step.red,step.green,step.blue,step.gray],step.duration);}
                else{const sprite=step.space==='upper'?ss._back2Sprite:ss._back1Sprite;if(sprite){const tone=sprite.getColorTone();restore.push(()=>sprite.setColorTone(tone));tween(sprite,'tone',[step.red,step.green,step.blue,step.gray],step.duration,start,v=>sprite.setColorTone(v),tone);}}return;
            }
            if(['picture','icon','plane'].includes(step.type)){
                const owners=step.type==='plane'||step.space==='screen'?[null]:sprites;
                for(const owner of owners){const key=step.type+':'+step.index+':'+(owner?spriteKeys.get(owner):'screen');
                    if(step.operation==='clear'){destroyLayer(key,[owner]);continue;}
                    if(step.operation==='move'){const entry=layers.get(key);if(entry){for(const k of ['x','y','opacity'])tween(entry,k,step[k],step.duration,start,v=>entry[k]=v,entry[k]);}continue;}
                    destroyLayer(key,[owner]);let bitmap;
                    if(step.type==='icon')bitmap=ImageManager.loadSystem('IconSet');else bitmap=ImageManager.loadPicture(step.name);
                    const graphic=step.type==='plane'?new TilingSprite(bitmap):new Sprite(bitmap);graphic.anchor?.set(.5,.5);
                    if(step.type==='icon'){const battler=chosen[sprites.indexOf(owner)]||subject,item=step.source==='action'?action?.item():step.source==='equip'?battler.equips?.()[step.equipIndex-1]:step.source==='shield'?battler.armors?.()[0]:null,index=step.source==='icon'?step.iconIndex:item?.iconIndex||0,size=ImageManager.iconWidth||32;graphic.setFrame(index%16*size,Math.floor(index/16)*size,size,size);}
                    if(step.type==='plane')graphic.move(step.x,step.y,step.width,step.height);
                    // A picture or icon on a battler is a child of its sprite: it follows every move and fades with a collapse; one from a battler state or reaction stays put after the state ends (Victor's blood splatter on a fallen battler) until a clear or the end of the battle.
                    const host=owner&&!room&&typeof owner.addChild==='function'?owner:(ss._battleField||ss);if(step.layer==='below')host.addChildAt(graphic,0);else host.addChild(graphic);
                    const entry={graphic,owner,type:step.type,x:step.x,y:step.y,opacity:step.opacity,step,start,roomKey:layerPrefix+key,hosted:host===owner};
                    layers.set(key,entry);if(stateOnly&&owner)(owner._rrLayers||=new Map()).set(key,entry);
                }return;
            }
            if(step.type==='balloon'){
                for(const sprite of sprites){const balloon=new Sprite_Balloon();balloon.setup(sprite,step.balloonId);ss._battleField.addChild(balloon);effects.push({balloon});restore.push(()=>{balloon.removeFromParent();balloon.destroy();});}return;
            }
            if(['direction','home','jump','leap','float','fall','opacity','pose','tint','whiten'].includes(step.type)){
                for(const sprite of sprites){const main=sprite._mainSprite||sprite,key=capture(sprite),home=homes[key];
                    // In a Battle Room a home is a place on the room's map, where sprite.x and y are the point on the screen it is drawn at.
                    if(step.type==='home'){const old=saved.get(sprite),at=room?sprite._reactorRoomPosition:null;if(step.operation==='here'){home.x=at?at.x:sprite.x/48;home.y=at?at.y:sprite.y/48;}else if(step.operation==='position'){home.x=step.x;home.y=step.y;}else if(room&&old.room){home.x=old.room.x;home.y=old.room.y;}else{home.x=old.x/48;home.y=old.y/48;}continue;}
                    if(step.type==='direction'){const target=step.direction==='opponents'?subject.opponentsUnit?.().members()?.[0]:selected[0]||targets[0],dest=ss.findTargetSprite(target),pose={x:sprite.x/48,y:sprite.y/48,facing:sprite._rrSequenceFacing??sprite._rrFacingYaw??P.spriteYaw(sprite,target)},yaw=B.directionYaw(step,pose,dest?{x:dest.x/48,y:dest.y/48}:null,{x:home.x,y:home.y}),rad=yaw*Math.PI/180,facing=Math.abs(Math.sin(rad))>=Math.abs(Math.cos(rad))?Math.sign(Math.sin(rad)):(sprite._rrFacing||-1);sprite._rrFacing=facing;sprite._rrFacingYaw=yaw;if(!P.usesSheet(sprite))effects.push({direction:sprite,facing});continue;}
                    if(step.type==='pose'){sprite._rrHeldPose=step.operation==='clear'?null:{motion:step.motion,frame:Math.max(0,step.frame-1)};continue;}
                    // Capture only the channels this sequence writes, at the first such step.
                    // A damage blink, a fade-in or a flash under way passes: what it ends on is kept, not the frame it is at.
                    if(step.type==='opacity')hold(sprite,'opacity',()=>['blink','appear','whiten'].includes(sprite._effectType)?255:sprite.opacity);
                    if(step.type==='tint')hold(sprite,'tone',()=>main.getColorTone?.());
                    if(step.type==='whiten')hold(sprite,'blend',()=>sprite._effectType==='whiten'||root.ReactorTargetFlash?.showsStock?.(main)?[0,0,0,0]:main.getBlendColor?.());
                    if(step.type==='opacity')tween(sprite,'opacity',Math.max(0,Math.min(255,step.opacity)),step.duration,start,v=>sprite.opacity=v,sprite.opacity);
                    else if(step.type==='tint')tween(sprite,'tone',[step.red,step.green,step.blue,step.gray],step.duration,start,v=>main.setColorTone?.(v),main.getColorTone?.()||[0,0,0,0]);
                    else if(step.type==='whiten'){main.setBlendColor?.([255,255,255,160]);tween(sprite,'whiten',0,Math.max(1,step.duration),start,v=>main.setBlendColor?.([255,255,255,v]),160);}
                    else{for(const e of effects)if(e.lift===sprite)sprite._rrLift=liftHeight(e,start);effects.push({lift:sprite,kind:step.type,height:step.height,start,end:start+Math.max(1,step.duration),from:sprite._rrLift||0});}
                }return;
            }
            if(step.type==='motion'&&(step.motionIndex||step.motionFrames||step.motionSpeed||step.motionLoop&&step.motionLoop!=='default'))for(const sprite of sprites){sprite._rrMotionOverride={...(step.motionIndex?{index:step.motionIndex-1}:{}),...(step.motionFrames?{frames:step.motionFrames}:{}),...(step.motionSpeed?{speed:step.motionSpeed}:{}),...(step.motionLoop&&step.motionLoop!=='default'?{loop:step.motionLoop==='loop'?true:step.motionLoop==='hold'?'once':false}:{}),name:step.motion};}
            else if(step.type==='motion')for(const sprite of sprites)delete sprite._rrMotionOverride;
            if(step.type==='wait'&&step.waitFor&&step.waitFor!=='frames'){
                let cancelled=false;
                return {
                    blocking:true,
                    cancel(){cancelled=true;},
                    isPlaying(){
                        if(cancelled)return false;
                        const activeTargets=step.filter&&step.filter!=='all'?choose(step):chosen;
                        const activeSprites=activeTargets.map(b=>ss?.findTargetSprite(b)).filter(Boolean);
                        if(step.waitFor==='animation'){
                            if(step.filter==='alive'&&!activeTargets.length)return false;
                            const animMedia=(adapter.media||[]).filter(m=>m.kind==='animation');
                            const hasRoleMatch=animMedia.some(m=>m.targets?.some(t=>activeTargets.includes(t)));
                            if(animMedia.some(m=>m.isPlaying()&&(!m.targets?.length||m.targets.some(t=>activeTargets.includes(t))||(step.role==='user'&&!hasRoleMatch&&!(step.filter==='alive'&&m.targets.every(t=>t?.isDead?.()))))))return true;
                            if((ss?._animationSprites||[]).some(a=>P.isSequenceSpritePlaying(a,ss)&&((a.targetObjects||[]).some(t=>activeTargets.includes(t))||(a._targets||[]).some(t=>activeSprites.includes(t)))))return true;
                            if((root.$gameTemp?._animationQueue||[]).some(r=>(!root.$dataAnimations||root.$dataAnimations[r.animationId])&&(r.targets||[]).some(t=>activeTargets.includes(t)&&!t?.isDead?.())))return true;
                            return activeSprites.some(s=>!(s._battler||s._actor||s._enemy)?.isDead?.()&&s.isAnimationPlaying?.());
                        }
                        if(step.waitFor==='move')return activeSprites.some(s=>!(s._battler||s._actor||s._enemy)?.isDead?.()&&s.isMoving?.());
                        if(step.waitFor==='motion')return activeSprites.some(s=>!(s._battler||s._actor||s._enemy)?.isDead?.()&&s._motion&&!s._motion.loop&&s._pattern<2);
                        if(step.waitFor==='popup')return activeSprites.some(s=>s._damages?.length);
                        if(step.waitFor==='effecting')return activeSprites.some(s=>s.isEffecting?.());
                        return false;
                    }
                };
            }
            if(step.type==='animation'&&step.animationSource&&step.animationSource!=='id'){const id=action?.item()?.animationId??0;raw={...raw,animationId:step.animationSource==='weapon'||id===-1?subject.attackAnimationId1?.()||0:Math.max(0,id)};}
            return original.cue(raw,start);
        };
        const updateRoomLayers=()=>{if(!room)return;for(const entry of layers.values()){
            const {graphic,owner,step}=entry;if(!owner||step.space==='screen'||graphic.bitmap?.isReady?.()===false)continue;
            const p=owner._reactorRoomPosition;if(!p)continue;
            const offset=new root.THREE.Vector3(entry.x/48,-entry.y/48,0).applyQuaternion(room.camera.quaternion),point={x:p.x+offset.x,y:p.y+offset.z,z:(p.z||0)+offset.y};
            const rect=graphic._frame?.width?graphic._frame:{x:0,y:0,width:graphic.bitmap.width,height:graphic.bitmap.height};
            room.sequenceBillboard(entry.roomKey,graphic.bitmap.canvas,rect,point,{scale:step.scale,rotation:step.angle+(frame-entry.start)*step.spin,opacity:entry.opacity/255});graphic.visible=false;
        }};
        if(room)(room.sequenceVisualUpdates||=new Set()).add(updateRoomLayers);
        adapter.pose=(positions,time)=>{
            frame=time;
            if(!room)for(const sprite of appearance.keys())if(sprite._rrAppliedLift){sprite.y+=sprite._rrAppliedLift;if(Number.isFinite(sprite._offsetY))sprite._offsetY+=sprite._rrAppliedLift;sprite._rrAppliedLift=0;}
            original.pose(positions,time);
            for(const effect of effects){
                if(effect.balloon){effect.balloon.update();continue;}
                if(effect.direction){const sprite=effect.direction,old=saved.get(sprite);sprite.scale.x=Math.abs(old.scaleX)*(effect.facing<0?1:-1);if(room&&!room.models.has(sprite._reactorRoomKey))sprite._reactorRoomPosition.facing=effect.facing*90;continue;}// A room's model keeps the yaw the pose gave it; a picture can only face left or right.
                if(effect.lift){effect.lift._rrLift=liftHeight(effect,time);continue;}
                const t=Math.min(1,Math.max(0,(time-effect.start)/Math.max(1,effect.end-effect.start)));
                const v=Array.isArray(effect.to)?effect.to.map((n,i)=>effect.from[i]+(n-effect.from[i])*t):effect.from+(effect.to-effect.from)*t;effect.apply(v);
            }
            for(const sprite of appearance.keys()){
                if(room){if(sprite._rrLift)sprite._reactorRoomPosition.z=(positions?.[spriteKeys.get(sprite)]?.z||0)+sprite._rrLift;continue;}
                const lift=(sprite._rrLift||0)*48;
                if(lift){sprite.y-=lift;if(Number.isFinite(sprite._offsetY))sprite._offsetY-=lift;}
                sprite._rrAppliedLift=lift;
            }
            visuals.pose(time);
            for(const entry of layers.values()){const {graphic,owner,step}=entry;graphic.opacity=entry.opacity;graphic.rotation=(step.angle+(time-entry.start)*step.spin)*Math.PI/180;graphic.scale?.set(step.scale);if(entry.type==='plane'){graphic.origin.x=(time-entry.start)*step.scrollX;graphic.origin.y=(time-entry.start)*step.scrollY;}else if(entry.hosted){graphic.x=entry.x;graphic.y=entry.y;}else{graphic.x=(owner?.x||0)+entry.x;graphic.y=(owner?.y||0)+entry.y;}}
        };
        adapter.cleanup=cancelled=>{try{if(!room)for(const sprite of appearance.keys())if(sprite._rrAppliedLift){sprite.y+=sprite._rrAppliedLift;if(Number.isFinite(sprite._offsetY))sprite._offsetY+=sprite._rrAppliedLift;sprite._rrAppliedLift=0;}original.cleanup(cancelled);}finally{
            visuals.cleanup();room?.sequenceVisualUpdates?.delete(updateRoomLayers);
            for(const fn of restore.reverse())fn();for(const key of [...layers.keys()])if(!(stateOnly&&layers.get(key).hosted))destroyLayer(key);
            for(const [sprite,old] of appearance){const main=sprite._mainSprite||sprite;
                // A dead enemy keeps what its collapse left (a few points of opacity, a blend colour): a reaction played over the collapse must not stand it back up.
                // So does one that has left the battle: it fades out once, and is not drawn again by a value put back.
                const battler=sprite._battler,gone=!!battler?.isEnemy?.()&&!!(battler.isDead?.()||battler.isHidden?.());
                const opacity=release(sprite,'opacity'),tone=release(sprite,'tone'),blend=release(sprite,'blend');
                if(!gone){if(opacity!==undefined)sprite.opacity=opacity;if(tone)main.setColorTone?.(tone);if(blend)main.setBlendColor?.(blend);}sprite._rrHeldPose=old.pose;sprite._rrGraphicMotion=old.motion;sprite._rrLift=0;sprite._rrAppliedLift=0;delete sprite._rrFacing;delete sprite._rrMotionOverride;sprite._homeX=old.homeX;sprite._homeY=old.homeY;}
        }};
        return adapter;
    };
    /**
     * Where a battler stands on the screen: its foot point and the top of
     * its picture, in canvas pixels. A model in a room is projected through
     * the room's camera; a flat sprite is measured from its frame.
     */
    P.battlerScreenBox=function(battler,{atRest=false}={}){
        const ss=BattleManager._spriteset,sprite=ss?.findTargetSprite?.(battler);if(!sprite)return null;
        const room=ss._reactorRoom;
        // `atRest`: in the room's resting picture (BattleRoomView.projectAtRest), the overview a cinematic battle comes back to.
        if(room&&sprite._reactorRoomPosition&&atRest&&room.projectAtRest&&room.cinematicEnabled?.()){
            const at=P.standingInRoom(sprite),record=sprite._reactorRoomKey?(room.models.get(sprite._reactorRoomKey)||room.billboards.get(sprite._reactorRoomKey)):null;
            const tall=record&&room.focusSize?room.focusSize(record).height:2,foot=room.projectAtRest(at),top=room.projectAtRest({...at,z:(at.z||0)+tall});
            const toGlobal=p=>ss._reactorRoomSprite?.toGlobal?ss._reactorRoomSprite.toGlobal(new PIXI.Point(p.x,p.y)):{x:p.x,y:p.y};
            const f=toGlobal(foot),t=toGlobal(top);
            return {x:f.x,top:t.y,bottom:f.y};
        }
        if(room&&sprite._reactorRoomPosition){
            const foot=room.project(P.standingInRoom(sprite)),bounds=sprite._reactorRoomKey?room.bounds(sprite._reactorRoomKey):null;
            const toGlobal=p=>ss._reactorRoomSprite?.toGlobal?ss._reactorRoomSprite.toGlobal(new PIXI.Point(p.x,p.y)):{x:p.x,y:p.y};
            const f=toGlobal(foot),t=toGlobal({x:foot.x,y:bounds?bounds.y:foot.y-96});
            return {x:f.x,top:t.y,bottom:f.y};
        }
        const main=sprite._mainSprite||sprite,g=sprite.getGlobalPosition?sprite.getGlobalPosition(new PIXI.Point()):{x:sprite.x,y:sprite.y};
        const height=(main._frame?.height||main.height||96)*Math.abs(sprite.scale?.y||1)*(main!==sprite?Math.abs(main.scale?.y||1):1);
        return {x:g.x,top:g.y-height,bottom:g.y};
    };
    /**
     * With BattlePresentation.json's "commandWindow": "battler", the actor
     * command window stands above the actor whose turn it is, in a flat
     * battle or a 3D room, wherever a HUD plugin would have parked it. Set
     * after the window's own update, so a HUD that moves it every frame
     * (MOG_BattleHud slides it to the actor's box) is overruled every frame.
     */
    P.anchorCommandWindow=function(window){
        const actor=BattleManager.actor?.();if(!(window.visible||window.active))return;
        // Chosen, it closes where it stood: let go, it jumped to the screen's corner for its closing frames (2026-12-13).
        if(!actor){const kept=window._rrAnchored;if(kept&&window.openness>0){window.x=kept.x;window.y=kept.y;}return;}
        // Placed by the battle's resting picture, not a cinematic shot under way (BattleRoomView.projectAtRest).
        const box=P.battlerScreenBox(actor,{atRest:true});if(!box||!Number.isFinite(box.x)||!Number.isFinite(box.top))return;
        const layerX=(Graphics.width-Graphics.boxWidth)/2,layerY=(Graphics.height-Graphics.boxHeight)/2;
        const x=Math.round(box.x-layerX-window.width/2),y=Math.round(box.top-layerY-window.height-8);
        window.x=Math.max(0,Math.min(Graphics.boxWidth-window.width,x));window.y=Math.max(0,Math.min(Graphics.boxHeight-window.height,y));
        window._rrAnchored={x:window.x,y:window.y};
    };
    P.installCommandWindowAnchor=function(){
        if(typeof Window_ActorCommand==='undefined')return;
        const update=Window_ActorCommand.prototype.update;
        Window_ActorCommand.prototype.update=function(){update.call(this);if(P.settings?.commandWindow==='battler')P.anchorCommandWindow(this);};
    };
    /**
     * MOG_BattleHud's MZ port draws each actor's name on a bare Bitmap, which
     * MZ starts in sans-serif (MV started it in the game font), so the name
     * is the one label on the HUD in the wrong face. It also draws at one
     * size, so a long name runs past its box. The name takes the game font
     * and shrinks until it fits the layout box.
     */
    P.installMogHudNames=function(){
        const Hud=root.Battle_Hud;if(!Hud?.prototype?.refresh_name)return;
        const refresh=Hud.prototype.refresh_name;
        Hud.prototype.refresh_name=function(){
            const bitmap=this._name?.bitmap,name=this._battler?._name;
            if(bitmap&&name){
                if($gameSystem?.mainFontFace)bitmap.fontFace=$gameSystem.mainFontFace();
                // The box art frames its inside by about 14 px a side; the name, outline included, stays within that.
                const box=this._layout?.bitmap?.width||this._hud_size?.[0]||bitmap.width,outline=bitmap.outlineWidth||0;
                const base=Number(root.Moghunter?.bhud_name_font_size)||bitmap.fontSize||20,limit=Math.max(40,Math.min(bitmap.width,box-28)-2*outline);
                bitmap.fontSize=base;while(bitmap.fontSize>10&&bitmap.measureTextWidth(name)>limit)bitmap.fontSize--;
                // A centred name is centred on the box itself, not on a bitmap parked off its left edge.
                if(Number(root.Moghunter?.bhud_name_align)===1&&Number.isFinite(this._pos_x))this._name.x=this._pos_x+Math.round((box-bitmap.width)/2);
            }
            refresh.call(this);
        };
    };
    P.installPsychronicHud=function(){
        if(!(PluginManager._scripts||[]).some(name=>/PSYCHRONIC_ATB-MZ/i.test(name))||typeof Window_Base==='undefined')return;
        const initialize=Window_Base.prototype.initialize;
        const present=(folder,name)=>{
            if(!name)return false;
            const extensions=ImageManager._imageExtensions||['.png'];
            const names=extensions.some(ext=>name.toLowerCase().endsWith(ext))?[name,name+'.png']:extensions.map(ext=>name+ext);
            // In a browser the build's file list says what shipped; without it, try the file.
            if(!Utils.isNwjs()){Utils.loadWebFileIndex();const index=Utils._webFileIndex;if(!index)return true;
                return names.some(file=>[file,file+'_',file.replace(/\.png$/i,'.png_')].some(candidate=>index.has(('img/'+folder+'/'+candidate).toLowerCase())));}
            const fs=require('fs'),path=require('path'),dir=path.join(path.dirname(process.mainModule.filename),'img',folder);
            return names.some(file=>[file,file+'_',file.replace(/\.png$/i,'.rpgmvp')].some(candidate=>fs.existsSync(path.join(dir,candidate))));
        };
        Window_Base.prototype.initialize=function(...args){
            // The plugin keeps Window_ATBBar private. Its base initialization
            // is the point before it asks for icon assets; adapt this instance.
            if(this.loadBattlerIcon&&this.loadBackgroundIcon&&this.setEnemySpriteFrame&&!this._reactorHudAssets){
                this._reactorHudAssets=true;const icon=this.loadBattlerIcon,background=this.loadBackgroundIcon;
                this.loadBattlerIcon=function(battler,sprite){
                    const enemy=!battler.isActor(),data=enemy?$dataEnemies[battler.enemyId()]:$dataActors[battler.actorId()];
                    if(!enemy||/<atb icon:\s*\d+>/i.test(data.note||''))return icon.call(this,battler,sprite);
                    const spec=Reactor3D.databaseModelSpec('enemies',battler.enemyId());
                    if(spec){
                        const update=sprite.update;sprite.update=function(){update.call(this);const source=SceneManager._scene?._spriteset?.findTargetSprite(battler),bitmap=source?._reactorBattler?.bitmap;
                            if(bitmap?.isReady()&&bitmap.width>1){
                                this.bitmap=bitmap;this.setFrame(0,0,bitmap.width,bitmap.height);this.scale.set(32/bitmap.width,32/bitmap.height);
                                // Shared render targets have bottom-up rows. Frame changes
                                // rebuild each sprite texture, so derive its UV pose from
                                // the bitmap source rather than another sprite's frame.
                                const rotate=bitmap.baseTexture?.source?.__reactorExternal?PIXI.groupD8.MIRROR_VERTICAL:0;
                                if(this.texture&&this.texture.rotate!==rotate){
                                    this.texture.rotate=rotate;this.texture.updateUvs?.();
                                }
                            }
                        };return;
                    }
                    const folders=['sv_enemies','enemies','characters'],folder=folders.find(folder=>present(folder,data.battlerName));
                    if(folder){const bitmap=ImageManager.loadBitmap('img/'+folder+'/',data.battlerName);bitmap.addLoadListener(()=>this.setEnemySpriteFrame(sprite,bitmap,data.battlerName));}
                    else this.loadFallbackIcon(sprite,1);
                };
                this.loadBackgroundIcon=function(battler,sprite){const params=PluginManager.parameters('PSYCHRONIC_ATB-MZ'),name=params[battler.isActor()?'actorIconBackground':'enemyIconBackground'];if(!present('system',name)){sprite.visible=false;return;}return background.call(this,battler,sprite);};
            }
            return initialize.apply(this,args);
        };
    };
    P.installPartyLimit=function(){
        if (!root.Game_Party || P.partyLimitInstalled) return;
        P.partyLimitInstalled=true;
        const proto=Game_Party.prototype,previous=proto.maxBattleMembers,set=proto.setMaxBattleMembers;
        proto.maxBattleMembers=function(){
            const configured=B.configuredBattleMembers(root.$dataSystem);
            if (configured===null) return previous.call(this);
            return B.configuredBattleMembers({maxBattleMembers:this._reactorBattleMemberLimit}) ?? configured;
        };
        // Preserve scripted party-size changes and their save-game lifetime.
        proto.setMaxBattleMembers=function(max){
            const value=B.configuredBattleMembers({maxBattleMembers:Number(max)});
            if (B.configuredBattleMembers(root.$dataSystem)!==null && value!==null) this._reactorBattleMemberLimit=value;
            if (set) return set.call(this,max);
        };
    };
    P.installBattlebackLoading=function(){
        if(!root.ImageManager||P.battlebacksInstalled)return;P.battlebacksInstalled=true;
        for(const name of ['loadBattleback1','loadBattleback2']){
            const load=ImageManager[name];if(!load)continue;
            ImageManager[name]=function(...args){
                const tid=typeof $gameTroop!=='undefined'&&$gameTroop&&($gameTroop._troopId||0);
                const cfg=tid>0?P.settings?.troops?.[tid]:null;
                const cfgMap=cfg?Number(cfg.mapId):0;
                const roomTroop=!!(cfg&&cfg.type==='room'&&(cfgMap>0||(cfgMap===-1&&typeof $gameMap!=='undefined'&&$gameMap&&$gameMap.mapId()>0)));
                if(P._creatingBattleRoom||root.SceneManager?._scene?._reactorUsesBattleRoom||roomTroop){
                    // Keep the sprites plugins expect, without requesting an unused file.
                    if(!P._emptyBattleback?.width)P._emptyBattleback=new Bitmap(1,1);
                    return P._emptyBattleback;
                }
                return load.apply(this,args);
            };
        }
    };
    /** Where a battler stands in the room now: its place, or where another battle engine has walked it to (`walkInRoom`). */
    P.standingInRoom=sprite=>sprite?._reactorRoomWalk?.at||sprite?._reactorRoomPosition;
    /**
     * Whether a flat battler's own moves (Sprite_Battler.startMove, a jump, a float) are walked in the room. Reactor's
     * sequences move battlers in the room themselves, so only where another battle engine runs the actions
     * (`compatibility`), whose attackers struck from their places. `battlerMoves` true or false in the troop's room or in
     * BattlePresentation.json says so outright.
     */
    P.walksInRoom=function(room){
        const set=room.settings?.battlerMoves??P.settings?.battlerMoves;if(set!==undefined&&set!==null)return !!set;
        return room._rrOtherEngine??=!!P.compatibility();
    };
    /** The room's floor `dx`, `dy` screen pixels from `from`, inside the map. Above the floor's far end, as far as the floor goes. */
    P.floorBeside=function(sprite,room,from,dx,dy){
        const ss=BattleManager._spriteset,holder=ss?._reactorRoomSprite,at=room.project(from);
        const pixel=share=>{
            if(!holder?.toGlobal||!holder.toLocal||!sprite.parent?.toLocal||!sprite.parent.toGlobal)return {x:at.x+dx*share,y:at.y+dy*share};
            const p=sprite.parent.toLocal(holder.toGlobal(new PIXI.Point(at.x,at.y)));
            return holder.toLocal(sprite.parent.toGlobal(new PIXI.Point(p.x+dx*share,p.y+dy*share)));
        };
        const inside=(value,size,home)=>Math.max(Math.min(0,home),Math.min(Math.max((size||1)-1,home),value));
        for(let share=1;share>.05;share-=.1){
            const p=pixel(share),floor=room.pick(p.x,p.y,from.z||0);
            if(floor)return {x:inside(floor.x,room.map?.width,from.x),y:inside(floor.y,room.map?.height,from.y)};
        }
        return {x:from.x,y:from.y};
    };
    /**
     * Walks a battler in the room as another battle engine moves its flat sprite. The end of a move is found on the
     * floor once, as the move starts, and the battler goes there in step with the flat sprite, so a camera that moves
     * on the way does not carry it along. A jump or a float lifts it.
     */
    P.walkInRoom=function(sprite,room){
        const home=sprite._reactorRoomPosition,ox=sprite._offsetX||0,oy=sprite._offsetY||0;
        const lift=sprite._battler?.isBattlerGrounded?.()?0:(sprite._jumpHeight||0)+(sprite._floatHeight||0);
        let walk=sprite._reactorRoomWalk;
        if(!home||!P.walksInRoom(room)||!ox&&!oy&&!lift&&!(sprite._movementDuration>0)){sprite._reactorRoomWalk=null;return home;}
        walk||=sprite._reactorRoomWalk={fromX:0,fromY:0,toX:0,toY:0,ox:0,oy:0,x:0,y:0,startX:0,startY:0,endX:0,endY:0};
        // Under way it goes to the move's end; at rest, or put somewhere by hand, that is where it stands.
        const moving=sprite._movementDuration>0,toX=moving?sprite._targetOffsetX||0:ox,toY=moving?sprite._targetOffsetY||0:oy;
        if(toX!==walk.toX||toY!==walk.toY){
            const end=toX||toY?P.floorBeside(sprite,room,home,toX,toY):home;
            Object.assign(walk,{fromX:walk.ox,fromY:walk.oy,toX,toY,startX:walk.x,startY:walk.y,endX:end.x-home.x,endY:end.y-home.y});
        }
        const wayX=walk.toX-walk.fromX,wayY=walk.toY-walk.fromY,length=wayX*wayX+wayY*wayY;
        const share=moving&&length>0?((ox-walk.fromX)*wayX+(oy-walk.fromY)*wayY)/length:1;
        walk.ox=ox;walk.oy=oy;
        walk.x=walk.startX+(walk.endX-walk.startX)*share;walk.y=walk.startY+(walk.endY-walk.startY)*share;
        const at=walk.at={...home,x:home.x+walk.x,y:home.y+walk.y};
        if(lift){const tile=room.project(at).y-room.project({...at,z:(at.z||0)+1}).y;if(tile>1)at.z=(at.z||0)+lift/tile;}
        return at;
    };
    P.roomScreenPosition=function(sprite,place=P.standingInRoom(sprite)) {
        const ss=BattleManager._spriteset,room=ss?._reactorRoom;if(!room||!place)return null;
        const p=room.project(place);
        if(ss._reactorRoomSprite?.toGlobal&&sprite.parent?.toLocal)return sprite.parent.toLocal(ss._reactorRoomSprite.toGlobal(new PIXI.Point(p.x,p.y)));
        return {x:p.x-(ss._battleField?.x||0),y:p.y-(ss._battleField?.y||0)};
    };
    P.installRoomAnchors=function(){
        // A boss collapse lasts as many frames as the sprite's bitmap is tall; a room battler's sprite is a one-pixel stand-in, so it would end in one frame with the model left half-faded. The model's height on screen stands in for the picture's.
        if(root.Sprite_Enemy?.prototype.startBossCollapse){
            const boss=Sprite_Enemy.prototype.startBossCollapse;
            Sprite_Enemy.prototype.startBossCollapse=function(){boss.call(this);const bounds=this._reactorRoomKey&&this._reactorRoomBounds;if(bounds)this._effectDuration=Math.max(48,Math.round(bounds.height||0));};
        }
        // Ash and Ember cut the sprite's own bitmap into shards. A room battler's sprite stands in for a model, so the room dissolves the model itself (its surface into shards, eaten from the feet up) and the sprite's collapse runs as long, so the battle waits; a key without a drawn model keeps the standard fade.
        if(root.Sprite_Enemy?.prototype.startParticleCollapse){
            const particle=Sprite_Enemy.prototype.startParticleCollapse;
            Sprite_Enemy.prototype.startParticleCollapse=function(preset){if(!this._reactorRoomKey)return particle.call(this,preset);const room=root.BattleManager?._spriteset?._reactorRoom,frames=room?.startDissolve?.(this._reactorRoomKey,preset)||0;this._effectType='collapse';if(typeof this.startCollapse==='function')this.startCollapse();else{this._effectDuration=32;this._appeared=false;}if(frames>0)this._effectDuration=Math.max(this._effectDuration,frames);};
        }
        for(const Class of [root.Sprite_Actor,root.Sprite_Enemy])if(Class){
            const position=Class.prototype.updatePosition;
            Class.prototype.updatePosition=function(...args){position?.apply(this,args);const p=P.roomScreenPosition(this);if(p){this.x=p.x;this.y=p.y;}};
        }
        if(root.Game_Enemy)for(const [method,axis] of [['screenX','x'],['screenY','y']]){
            const original=Game_Enemy.prototype[method];if(!original)continue;
            Game_Enemy.prototype[method]=function(){const sprite=BattleManager._spriteset?.findTargetSprite?.(this),p=sprite&&P.roomScreenPosition(sprite);return p?p[axis]:original.call(this);};
        }
        // MOG_BattleCursor keeps its sprite class inside a closure, so it is patched through the instances the spriteset creates: once, on their prototype.
        const patchCursor=proto=>{
            if(!proto||proto._reactorRoomAnchored||typeof proto.posX!=='function'||typeof proto.posY!=='function')return;proto._reactorRoomAnchored=true;
            const x=proto.posX,y=proto.posY;
            const anchor=cursor=>{
                const sprite=cursor._battlerSprite,bounds=sprite?._reactorRoomBounds,ss=BattleManager._spriteset;if(!bounds||!ss?._reactorRoom||!cursor.parent)return null;
                const px=cursor._align===3?bounds.x:cursor._align===4?bounds.x+bounds.width:bounds.x+bounds.width/2;
                // Above sits on the top of the head (the cursor picture hangs from that point), Center mid-body, Below at the feet.
                const py=cursor._align===0?bounds.y+bounds.height:cursor._align===2?bounds.y:bounds.y+bounds.height/2;
                return cursor.parent.toLocal(ss._reactorRoomSprite.toGlobal(new PIXI.Point(px,py)));
            };
            proto.posX=function(){const p=anchor(this);return p?p.x+this._position.xOffset+this._effect.waveX+this._battler._battleCursor.X_Offset:x.call(this);};
            proto.posY=function(){const p=anchor(this);return p?p.y+this._position.yOffset+this._effect.waveY+this._battler._battleCursor.Y_Offset:y.call(this);};
        };
        P.patchBattleCursors=spriteset=>{for(const child of spriteset?._sprtField2?.children||[])if(child&&child._battlerSprite&&typeof child.posX==='function')patchCursor(Object.getPrototypeOf(child));};
        if(root.BattleCursorSprite)patchCursor(BattleCursorSprite.prototype);
        const createCursor=root.Spriteset_Battle?.prototype.createBattleCursor;
        if(createCursor)Spriteset_Battle.prototype.createBattleCursor=function(){createCursor.call(this);P.patchBattleCursors(this);};
    };
    /**
     * What the engine does to a battler's sprite, done to its model: the
     * sprite's opacity, the blend colour a damage flash, an animation flash
     * or a collapse puts on it, the additive blend of a collapse, and gone
     * for good once a dead enemy has finished collapsing (the engine leaves
     * the sprite at a few points of opacity; a model that faint still reads
     * as standing there).
     */
    /** How slow a kill makes the battle and for how many frames of the screen (a battle on the map: 0.4 for 36 to 44). */
    P.SLOW_KILL={scale:.4,frames:44};
    /** Slow motion comes and goes by this much of the battle's speed a frame. */
    P.TIME_RAMP=.08;
    P._slow=null;P._ts=1;P._clock=0;
    /** Only in a room on Cinematic Cuts, with the game's battle camera not off and its slow motion on, and never in a battle shared online (each player's game would fall out of step with the others). */
    P.slowAllowed=function(){
        const manager=typeof BattleManager!=='undefined'?BattleManager:null,room=manager?._spriteset?._reactorRoom;
        if(!room?.cinematicEnabled?.()||room.disposed)return false;
        if(typeof SceneManager==='undefined'||typeof Scene_Battle==='undefined'||!(SceneManager._scene instanceof Scene_Battle))return false;
        if(root.ReactorOnlineBattle?.isShared?.())return false;
        const camera=root.ReactorFight?.Camera?.settings?.();
        return !camera||(camera.level!=='off'&&camera.slowMotion!==false);
    };
    P.slowMotion=function(scale,frames){P._slow={scale:Math.max(.1,Math.min(1,scale)),left:Math.max(0,frames|0)};};
    /** How fast the battle runs: 1, or less in slow motion. Eased, never a step. */
    P.timeScale=()=>P._ts;
    /** One frame of the screen: the speed moves toward what is asked, and what is asked runs out. */
    P.rampSlow=function(){
        const slow=P._slow,target=slow&&slow.left>0?slow.scale:1;
        if(slow&&slow.left>0)slow.left--;else P._slow=null;
        const d=target-P._ts;P._ts=Math.abs(d)<=P.TIME_RAMP?target:P._ts+Math.sign(d)*P.TIME_RAMP;
        return P._ts;
    };
    P.resetSlow=function(){P._slow=null;P._ts=1;P._clock=0;};
    P.mirrorSpriteLook=function(sprite,battler,record){
        const object=record?.object;if(!object)return;
        // A dissolving model owns its own look: the room eats it from the feet up and hides it at the end.
        if(record.dissolve){object.visible=!record.dissolve.done;
            // The hit blink may have left its white on the materials the frame before; the shards must come off the model's own colours.
            if(!record.dissolve.lookCleared){record.dissolve.lookCleared=true;const T=root.THREE;object.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:[node.material]){if(!material)continue;const tint=material.userData?.rrBlend;if(tint)tint.value.w=0;if(material.userData?.rrOriginalOpacity!==undefined)material.opacity=material.userData.rrOriginalOpacity;if(T&&material.blending!==T.NormalBlending)material.blending=T.NormalBlending;root.Reactor3D?.touchMaterial?.(material);}});}
            return;}
        const main=sprite._mainSprite||sprite,color=main.getBlendColor?.(),
            // A stock flash is put on the battler; an actor's picture is a sprite of its own, whose colour is a step's. Whichever shows one is worn.
            blend=main.hitFlashBlendColor?.()||sprite.hitFlashBlendColor?.()||(color?.[3]>0?color:sprite.getBlendColor?.())||color||[0,0,0,0],strength=Math.max(0,Math.min(1,(blend[3]||0)/255)),
            // (A sprite answers "add" for the 1 it was given.)
            adds=mode=>mode===1||mode==='add',additive=adds(sprite.blendMode)||adds(main.blendMode);
        const dead=typeof battler.isDead==='function'&&battler.isDead(),collapsed=dead&&!sprite._effectType&&sprite.opacity<32;
        // The stock damage blink switches a sprite off and on; a model would vanish, so it flashes white on the off frames instead.
        const blinking=sprite._effectType==='blink',blinkOff=blinking&&sprite.opacity===0,opacity=blinking?255:sprite.opacity;
        object.visible=battler.isAppeared()&&sprite.visible!==false&&opacity>0&&!collapsed;
        const T=root.THREE,wanted=T?(additive?T.AdditiveBlending:T.NormalBlending):null;
        const tr=blinkOff?1:(blend[0]||0)/255,tg=blinkOff?1:(blend[1]||0)/255,tb=blinkOff?1:(blend[2]||0)/255,tw=blinkOff?.7:strength;
        const prevLook=record._lastLook;
        if(!prevLook||prevLook.op!==opacity||prevLook.add!==additive||prevLook.r!==tr||prevLook.g!==tg||prevLook.b!==tb||prevLook.w!==tw){
            if(!prevLook)record._lastLook={op:opacity,add:additive,r:tr,g:tg,b:tb,w:tw};
            else{prevLook.op=opacity;prevLook.add=additive;prevLook.r=tr;prevLook.g=tg;prevLook.b=tb;prevLook.w=tw;}
            object.traverse(node=>{for(const material of Array.isArray(node.material)?node.material:[node.material]){if(!material)continue;
                material.userData||={};material.userData.rrOriginalOpacity??=material.opacity;
                const oldOp=material.opacity,oldTr=material.transparent,oldBl=material.blending;
                const was=material.userData.rrBlend?.value,oldX=was?was.x:-1,oldY=was?was.y:-1,oldZ=was?was.z:-1,oldW=was?was.w:-1;
                material.opacity=material.userData.rrOriginalOpacity*opacity/255;
                // See-through only while it fades or glows, and in one pass. three draws a see-through two-sided material
                // as two programs, its back and its front, and marks the material changed twice a frame to do it: the
                // shader warm-up took that for a material that keeps changing and let both be built at once, with the
                // game stopped (190 to 240 ms at an enemy's collapse, 2026-11-13). Marked changed once here, the model
                // keeps its solid program until the see-through one is built (`ShaderWarmup.recompile`). A one-sided
                // material was never marked at all, and stayed solid through its fade.
                if(opacity<255||additive){if(!material.transparent){material.userData.rrFade={single:material.forceSinglePass===true};material.transparent=true;material.forceSinglePass=true;material.needsUpdate=true;}}
                else if(material.userData.rrFade){material.transparent=false;material.forceSinglePass=material.userData.rrFade.single;material.userData.rrFade=null;material.needsUpdate=true;}
                const tint=material.userData.rrBlend||(material.userData.rrBlend={value:{x:0,y:0,z:0,w:0}});
                tint.value.x=tr;tint.value.y=tg;tint.value.z=tb;tint.value.w=tw;
                if(wanted!==null&&material.blending!==wanted)material.blending=wanted;
                // (Every frame of a battle: stamped only when a number changed.)
                if(oldOp!==material.opacity||oldTr!==material.transparent||oldBl!==material.blending||oldX!==tr||oldY!==tg||oldZ!==tb||oldW!==tw)root.Reactor3D?.touchMaterial?.(material);
            }});
        }
        // The engine shakes a boss as it collapses: the model shakes the same few pixels, across the screen.
        const shake=Number(sprite._shake)||0,room=root.BattleManager?._spriteset?._reactorRoom;
        if(T&&room?.camera&&object.position){const right=new T.Vector3().setFromMatrixColumn(room.camera.matrixWorld,0).normalize();
            const previous=object.userData.rrShake||0;if(previous)object.position.addScaledVector(object.userData.rrShakeAxis||right,-previous);
            if(shake){object.position.addScaledVector(right,shake/48);object.userData.rrShakeAxis=right;}object.userData.rrShake=shake?shake/48:0;}
    };
    P.publishRoomBounds=function(sprite,room,key){
        const bounds=room.bounds(key);if(!bounds)return;sprite._reactorRoomBounds=bounds;
        const p=P.roomScreenPosition(sprite);if(p){const home=sprite._reactorRoomWalk?P.roomScreenPosition(sprite,sprite._reactorRoomPosition):p;sprite.x=p.x;sprite.y=p.y;sprite._homeX=home.x;sprite._homeY=home.y;}
        // Publish projected dimensions without changing the source frame used
        // to draw a sprite sheet into the room's billboard texture.
        for(const node of new Set([sprite,sprite._mainSprite].filter(Boolean))){
            node._reactorRoomBounds=bounds;if(node._reactorRoomDimensions)continue;node._reactorRoomDimensions=true;
            for(const key of ['width','height']){let proto=node,descriptor;while(proto&&!descriptor){descriptor=Object.getOwnPropertyDescriptor(proto,key);proto=Object.getPrototypeOf(proto);}if(!descriptor?.get)continue;
                Object.defineProperty(node,key,{configurable:true,get(){return this._reactorRoomBounds?.[key]??descriptor.get.call(this);},set(value){descriptor.set?.call(this,value);}});
            }
        }
        if(sprite._stateIconSprite)sprite._stateIconSprite.y=bounds.y-room.project(P.standingInRoom(sprite)).y-20;
    };
    P.isSequenceSpritePlaying=function(sprite,ss){
        if(!sprite||sprite.destroyed||sprite._rrAssetError)return false;
        if(sprite._bitmap1?.isError?.()||sprite._bitmap2?.isError?.()){sprite._rrAssetError=true;sprite._playing=false;sprite._duration=0;return false;}
        if(ss?._animationSprites&&!ss._animationSprites.includes(sprite))return false;
        if(sprite._targets?.length&&sprite._targets.every(t=>t?.destroyed))return false;
        return !!sprite.isPlaying?.();
    };
    P.installSequenceAnimations=function(){
        if(!root.Spriteset_Base)return;
        const proto=Spriteset_Base.prototype,create=proto.createAnimation,busy=proto.isAnimationPlaying;
        proto.createAnimation=function(request){
            const ticket=request._reactorSequenceMedia;if(!ticket)return create.call(this,request);
            if(root.$dataAnimations&&!root.$dataAnimations[request.animationId]){ticket.pending=false;ticket.sprites=[];return;}
            const before=new Set(this._animationSprites);
            try{return create.call(this,request);}finally{
                ticket.pending=false;ticket.sprites=this._animationSprites.filter(s=>!before.has(s));
                for(const sprite of ticket.sprites){
                    sprite._reactorSequenceMedia=ticket;
                    const t=ticket.transform,scale=t.scale??1;
                    sprite._animation={...sprite._animation,scale:(sprite._animation.scale??100)*scale};
                    const effName=sprite._animation?.effectName;
                    if(effName&&!sprite._animation?.frames){
                        const fail=()=>{sprite._rrAssetError=true;sprite._playing=false;};
                        const layer=root.Sprite_Animation?.SceneLayer;
                        if(sprite._effect&&layer?.load&&layer.cache?.get?.(effName)===sprite._effect)layer.load(effName,fail);
                        else if(sprite._effect&&root.EffectManager?.load&&root.EffectManager.makeUrl&&root.EffectManager._cache?.[root.EffectManager.makeUrl(effName)]===sprite._effect)root.EffectManager.load(effName,fail);
                    }
                    if(sprite._bitmap1?.isError?.()||sprite._bitmap2?.isError?.()){sprite._rrAssetError=true;sprite._playing=false;sprite._duration=0;}
                    const offset=()=>{
                        const points=(sprite.targetObjects||[]).map(b=>this.findTargetSprite(b)?._reactorRoomPosition).filter(Boolean);
                        if(ticket.room&&points.length){let x=0,y=0;for(const p of points){const a=ticket.room.project(p),b=ticket.room.project({x:p.x+(t.x||0),y:p.y+(t.y||0),z:(p.z||0)+(t.z||0)});x+=b.x-a.x;y+=b.y-a.y;}return {x:x/points.length,y:y/points.length};}
                        return {x:(t.x||0)*48,y:((t.y||0)-(t.z||0))*48};
                    };
                    if(sprite.targetPosition){const original=sprite.targetPosition;sprite.targetPosition=function(...args){const p=original.apply(this,args),d=offset();return {x:p.x+d.x,y:p.y+d.y};};}
                    else if(sprite.updatePosition){const original=sprite.updatePosition;sprite.updatePosition=function(...args){original.apply(this,args);const d=offset();this.x+=d.x;this.y+=d.y;};}
                    if(sprite.updateCellSprite){const original=sprite.updateCellSprite;sprite.updateCellSprite=function(cell,...args){original.call(this,cell,...args);cell.x*=scale;cell.y*=scale;cell.scale.x*=scale;cell.scale.y*=scale;};}
                }
            }
        };
        proto.isAnimationPlaying=function(){
            // The sequence player owns its waits. Ordinary/plugin animations
            // retain the original spriteset busy behavior.
            if(this._animationSprites?.some(s=>s._reactorSequenceMedia))return this._animationSprites.some(s=>!s._reactorSequenceMedia);
            return busy.call(this);
        };
    };
    P.battlerIdentity = battler => battler?.isActor?.()?{kind:'actors',id:battler.actorId(),classId:battler.currentClass?.()?.id||0}:{kind:'enemies',id:battler?.enemyId?.(),classId:0};
    P.graphicFor = battler => {
        if(!battler||P.enginePlugins().graphics)return null;const {kind,id}=P.battlerIdentity(battler),config=P.settings[kind]?.[id]?.graphic;
        if(!config?.mode||config.mode==='auto'||config.mode==='model')return null;
        let graphic=B.graphic(P.settings,kind,id,battler.actor?.()||battler.enemy?.());
        if(graphic.type==='character'&&battler.isDead?.()&&graphic.damagedName)graphic={...graphic,name:graphic.damagedName,index:graphic.damagedIndex||0,direction:graphic.damagedDirection||2};
        const states=(battler.states?.()||[]).map(state=>({priority:state.priority,...P.settings.states?.[state.id]?.graphicMotion})).sort((a,b)=>(b.priority||0)-(a.priority||0));
        const state=states.find(state=>state.motion||state.index!==undefined),name=P.battlerState(battler,{}),speed=(graphic.motions?.[name]?.speed||graphic.speed||12)*states.reduce((n,state)=>n*(state.speedMultiplier||1),1);
        if(state||states.some(state=>state.speedMultiplier))graphic={...graphic,motions:{...graphic.motions,[name]:{...graphic.motions?.[name],...(state?{index:state.index??B.spriteMotions[state.motion]??1,frames:state.frames||undefined,direction:state.direction||undefined,loop:state.loop??true}:{}),speed:Math.max(1,state?.speed||speed)}}};
        return graphic;
    };
    P.requestGraphicMotion = (sprite,name) => {sprite._rrGraphicMotion={name,start:sprite._rrGraphicFrame||0};};
    // The engine asks an undecided side-view actor for 'walk' and a decided one for 'wait': the idle bob of a side-view sheet. On a character sheet those are the walk cycle, so a battler drawn from one stands still on them unless a sequence or battler state is the one asking.
    P.engineMotion = (sprite,name) => {
        if(name!=='walk'&&name!=='wait')return name;
        const battler=sprite._battler||sprite._actor||sprite._enemy;if(P.graphicFor(battler)?.type!=='character')return name;
        if(sprite._rrStatePlayer||root.BattleManager?._reactorSequence?.adapter?.owns?.(sprite))return name;
        return 'idle';
    };
    // Whether the project wrote a sequence for this battler's state (through its own binding, its class, or a state it is under).
    P.authoredState=(battler,state)=>{const identity=P.battlerIdentity?.(battler);if(!identity||!P.settings||P.enginePlugins().states)return false;return !!B.resolveState(P.settings,P.sequences,identity.kind,identity.id,state,identity.classId,null,(battler.states?.()||[]).map(s=>s.id));};
    P.battlerState = (battler,sprite) => {
        if(battler.isDead?.())return 'dead';
        const index=battler.stateMotionIndex?.();if(index===2)return 'sleep';if(index===1)return 'abnormal';
        if(battler.isGuard?.()||battler.isGuardWaiting?.())return 'guard';
        if(battler.isChanting?.())return 'chant';
        if(battler.isDying?.())return 'dying';
        if(sprite.isMoving?.())return 'moving';
        if(battler.isInputting?.())return 'input';
        if(battler.isActing?.())return 'ready';
        return 'idle';
    };
    P.updateGraphicBitmap = (sprite,graphic,kind) => {
        const key=JSON.stringify(graphic),main=sprite._mainSprite||sprite;
        if(sprite._rrGraphicKey!==key){
            if(sprite._reactorBattler){root.Reactor3D?.releaseBattlerState?.(sprite._reactorBattler);sprite._reactorBattler=null;}
            sprite._rrGraphicBaseScale||={x:main.scale.x,y:main.scale.y,offsetY:main.y||0};
            sprite._rrGraphicKey=key;sprite._rrGraphicFrame=0;
            if(sprite._shadowSprite)sprite._shadowSprite.visible=!graphic.hideShadow;
            main.bitmap=graphic.name?ImageManager.loadBitmap('img/'+graphic.folder+'/',graphic.name):new Bitmap(1,1);
            const scale=Math.max(.1,Math.min(10,graphic.scale||1));
            // A side-view sheet drawn for an enemy is mirrored to face the party; a character sheet turns by row and is never mirrored.
            main.scale?.set(scale*(graphic.mirror?-1:1)*(kind==='enemies'&&graphic.type!=='static'&&graphic.type!=='character'?-1:1),scale);
            if(kind==='enemies'){sprite.initVisibility?.();sprite.setHue?.(sprite._enemy.battlerHue?.()||0);}
        }
    };
    P.updateGraphicFrame = (sprite,graphic) => {
        const main=sprite._mainSprite||sprite,bitmap=main.bitmap;if(!bitmap?.isReady?.()||!bitmap.width||!bitmap.height)return;
        const battler=sprite._actor||sprite._enemy,time=sprite._rrGraphicFrame||0;
        let motion=sprite._rrGraphicMotion;
        if(motion){const mapping=graphic.motions?.[motion.name]||{},length=(mapping.frames||graphic.frames||3)*(mapping.speed||graphic.speed||12);
            if(mapping.loop!==true&&mapping.loop!=='once'&&time-motion.start>=length&&!['idle','moving','walk','run','guard','chant','victory','dead'].includes(motion.name))sprite._rrGraphicMotion=motion=null;}
        const override=sprite._rrMotionOverride;if(override&&motion?.name===override.name)graphic={...graphic,motions:{...graphic.motions,[override.name]:{...graphic.motions?.[override.name],...override}}};
        const held=sprite._rrHeldPose,facingYaw=sprite._reactorRoomPosition?.facing??P.spriteYaw(sprite);
        const frame=B.graphicFrame(graphic,bitmap.width,bitmap.height,held?.motion||motion?.name||P.battlerState(battler,sprite),held?held.frame*(graphic.speed||12):motion?time-motion.start:time,facingYaw);
        if(main!==sprite)main.y=-(graphic.offsetY||0);
        main.setFrame(frame.x,frame.y,frame.width,frame.height);
        if(main!==sprite)sprite.setFrame(0,0,frame.width,frame.height);
    };
    P.installGraphics = () => {
        for(const [Class,kind] of [[root.Sprite_Actor,'actors'],[root.Sprite_Enemy,'enemies']])if(Class){
            const bitmap=Class.prototype.updateBitmap,frame=Class.prototype.updateFrame,update=Class.prototype.update,motion=Class.prototype.startMotion;
            Class.prototype.updateBitmap=function(...args){const g=P.graphicFor(this._actor||this._enemy);if(g){P.updateGraphicBitmap(this,g,kind);return;}if(this._rrGraphicKey){const main=this._mainSprite||this,old=this._rrGraphicBaseScale;if(old){main.scale.set(old.x,old.y);main.y=old.offsetY;}this._rrGraphicKey=null;this._rrGraphicBaseScale=null;this._battlerName='';}return bitmap?.apply(this,args);};
            Class.prototype.updateFrame=function(...args){const g=P.graphicFor(this._actor||this._enemy);if(g){P.updateGraphicFrame(this,g);return;}return frame?.apply(this,args);};
            Class.prototype.startMotion=function(name){P.requestGraphicMotion(this,P.engineMotion(this,name));return motion?.call(this,name);};
            Class.prototype.update=function(...args){this._rrGraphicFrame=(this._rrGraphicFrame||0)+1;const result=update?.apply(this,args);if(kind==='enemies'&&P.graphicFor(this._enemy)&&this._enemy?.isWeaponAnimationRequested?.()){if(P.graphicFor(this._enemy).showWeapon!==false){if(!this._rrWeaponSprite){this._rrWeaponSprite=new Sprite_Weapon();this.addChild(this._rrWeaponSprite);}this._rrWeaponSprite.setup(this._enemy.weaponImageId());}this._enemy.clearWeaponAnimation();}return result;};
        }
        if(root.Game_Enemy){
            const proto=Game_Enemy.prototype,weapons=proto.weapons,animation=proto.attackAnimationId1,perform=proto.performAttack;
            proto.weapons=function(){const ids=(P.settings.enemies?.[this.enemyId()]?.graphic?.weaponIds||[]).filter(id=>Number(id)>0);return ids.length?ids.map(id=>$dataWeapons[id]).filter(Boolean):weapons?.call(this)||[];};
            proto.attackAnimationId1=function(){return P.settings.enemies?.[this.enemyId()]?.graphic?.attackAnimationId||this.rrWeaponAnimationId?.()||animation?.call(this)||0;};
            proto.performAttack=function(){const g=P.settings.enemies?.[this.enemyId()]?.graphic;if(g?.mode&&g.mode!=='auto'){this.requestMotion?.('thrust');if(g.showWeapon!==false){const type=this.weapons()[0]?.wtypeId,motion=$dataSystem.attackMotions?.[type];if(motion)this.startWeaponAnimation?.(motion.weaponImageId);}return;}return perform?.call(this);};
        }
        // The stock side-view step (48 px forward while inputting or acting, back home after, the retreat on escape) belongs to sprite-sheet actors with no authored states. A battler drawn from a native graphic, or one whose input state is authored, is placed by its sequences alone.
        // Likewise the stock entry (a 30-frame run in from 300 px off home): such an actor, or one whose entry state is authored, starts at home and its entry sequence plays there. The run in kept the battle busy at its first update, when an ATB plugin's turn count can pass the troop's turn-0 page by.
        if(root.Sprite_Actor){const entry=Sprite_Actor.prototype.startEntryMotion;Sprite_Actor.prototype.startEntryMotion=function(...args){const actor=this._actor;if(actor&&(P.graphicFor(actor)||P.authoredState(actor,'entry'))){this.startMove(0,0,0);return;}return entry?.apply(this,args);};}
        if(root.Sprite_Actor){const target=Sprite_Actor.prototype.updateTargetPosition;Sprite_Actor.prototype.updateTargetPosition=function(...args){const actor=this._actor;if(actor&&(P.graphicFor(actor)||P.authoredState(actor,'input')))return;return target?.apply(this,args);};}
        if(root.Sprite_Actor){const setup=Sprite_Actor.prototype.setupWeaponAnimation;Sprite_Actor.prototype.setupWeaponAnimation=function(){if(P.graphicFor(this._actor)?.showWeapon===false){this._actor.clearWeaponAnimation?.();return;}return setup?.call(this);};}
        if(root.Game_Actor){const visible=Game_Actor.prototype.isSpriteVisible;Game_Actor.prototype.isSpriteVisible=function(){const g=P.settings.actors?.[this.actorId()]?.graphic;return g?.mode&&g.mode!=='auto'?true:visible.call(this);};}
        for(const Class of [root.Game_Actor,root.Game_Enemy])if(Class){
            const methods={performDamage:'damage',performEvasion:'evade',performMagicEvasion:'magicEvade',performCollapse:'collapse',performVictory:'victory',performEscape:'escape'};
            for(const [method,name] of Object.entries(methods)){const prior=Class.prototype[method];Class.prototype[method]=function(...args){const result=prior?.apply(this,args),sprite=SceneManager._scene?._spriteset?.findTargetSprite(this);
                // Victory and escape asked for again while they play keep playing: an end-of-battle check can ask every frame (YEP Victory Aftermath does), which restarted them on their first frame. Asked again after they end, they play again.
                if((name==='victory'||name==='escape')&&sprite?._rrStateName===name)return result;
                if(sprite)P.requestGraphicMotion(sprite,name);this._rrReaction=name;
                // A model in a room takes the hit on the body: knocked back from the attacker, then springing forward.
                if(name==='damage'&&sprite?._reactorRoomKey){const room=SceneManager._scene?._spriteset?._reactorRoom,attacker=SceneManager._scene?._spriteset?.findTargetSprite(BattleManager._subject);room?.startRecoil(sprite._reactorRoomKey,P.standingInRoom(attacker)||null);}
                return result;};}
            const perform=Class.prototype.performAction;Class.prototype.performAction=function(action){const result=perform?.call(this,action),sprite=SceneManager._scene?._spriteset?.findTargetSprite(this);if(sprite)P.requestGraphicMotion(sprite,action.isAttack?.()?'attack':action.isGuard?.()?'guard':action.isItem?.()?'item':action.isMagical?.()?'cast':'skill');return result;};
        }
    };
    /**
     * Battlers in a Battle Room carry their equipped weapon (owner, 2026-12-13: as units do in a Tactical battle; it was
     * seen only while a sequence showed it). The weapon's 3D model (Database › Weapons) is held as the battler's own
     * attack shows it first (the first Show step of its weapon in the sequence its attack resolves to), else in the right
     * fist. A battler that wields two carries the second in the left hand: as its attack shows the second weapon (Equip
     * Index 2), else the first one's hold in the other hand (owner: dual wield, a short sword in each hand). They are put
     * away while the battler's own action shows a weapon of its own, and when it falls. BattlePresentation
     * "carryWeapons": false (System 1 › Options) turns it off.
     */
    P.carryStep=function(battler,index=0){
        const weapon=battler?.weapons?.()?.[index],R=root.Reactor3D;if(!weapon||!R?.databaseModelSpec?.('weapons',weapon.id))return null;
        let sequence=null;
        try{sequence=B.resolve(P.settings,P.sequences,{kind:'skills',itemId:battler.attackSkillId?.()||1,isAttack:true,weaponIds:battler.weapons().map(w=>w.id),classId:battler.isActor?.()?battler.currentClass?.()?.id:0,magical:false,animationId:0,battlerKind:battler.isActor?.()?'actors':'enemies',battlerId:battler.isActor?.()?battler.actorId():battler.enemyId?.()});}catch(error){sequence=null;}
        const shows=n=>sequence?.steps?.find(st=>st.type==='weapon'&&B.weaponMode(st)==='show'&&(st.iconSource||'weapon')==='weapon'&&(st.equipIndex||1)===n&&['rightHand','leftHand'].includes(st.attachment)&&st.weaponGraphic!=='sheet');
        let authored=shows(index+1);
        // The second weapon with no hold of its own: the first one's, in the other hand, held in one hand.
        if(!authored&&index>0){const first=shows(1);if(first)authored={...first,attachment:first.attachment==='leftHand'?'rightHand':'leftHand',equipIndex:index+1,hands:'one',bone:undefined};}
        const step={...(authored||B.step('weapon',{mode:'show',attachment:index>0?'leftHand':'rightHand',iconSource:'weapon',equipIndex:index+1,...(index>0?{hands:'one'}:{})})),role:'user',duration:0};
        // Two carried at once: each in its own hand.
        if(index===0&&battler.weapons().length>1&&step.hands==='both')step.hands='one';
        return {step,weaponId:weapon.id};
    };
    P.updateCarried=ss=>{
        const room=ss?._reactorRoom;if(!room)return;
        const on=P.settings?.carryWeapons!==false,own=BattleManager._reactorSequence?.adapter;
        for(const sprite of ss.battlerSprites?.()||[]){
            const battler=sprite._battler||sprite._actor||sprite._enemy,alive=on&&battler&&!battler.isDead?.()&&sprite._reactorRoomKey&&room.models.has(sprite._reactorRoomKey);
            const weapons=alive?(battler.weapons?.()||[]).slice(0,2):[],carries=sprite._rrCarry||(sprite._rrCarry=[]),busy=!!(own?.owns?.(sprite)&&own.visuals?.held?.has(sprite));
            sprite._rrCarryNone||=[];
            for(let index=0;index<2;index++){
                const weaponId=weapons[index]?.id||0;let carry=carries[index];
                if(carry&&carry.weaponId!==weaponId){carry.visuals.cleanup();carry=carries[index]=null;}
                if(!weaponId||sprite._rrCarryNone[index]===weaponId)continue;
                if(!carry){
                    const want=P.carryStep(battler,index);if(!want){sprite._rrCarryNone[index]=weaponId;continue;}
                    const visuals=P.sequenceVisuals({ss,room,subject:battler,manager:BattleManager,targets:[],stateOnly:true});
                    visuals.cue(want.step,0,[battler]);carry=carries[index]={visuals,weaponId,frame:0};
                }
                // Put away while the battler's own sequence holds a weapon of its own.
                const entry=carry.visuals.held.get(sprite),record=entry&&room.models.get(entry.key);
                if(busy){if(entry)entry.putAway=true;if(record?.object)record.object.visible=false;carry.hidden=true;continue;}
                if(entry)entry.putAway=false;
                carry.hidden=false;carry.visuals.pose(++carry.frame);
            }
        }
    };
    P.dropCarried=ss=>{for(const sprite of ss?.battlerSprites?.()||[]){for(const carry of sprite._rrCarry||[])carry?.visuals.cleanup();sprite._rrCarry=null;delete sprite._rrCarryNone;}};
    // `cut` (the battle's end, the scene's) ends their animations at once; otherwise (an action starting) a state's
    // animations are held and others play out.
    P.cancelStates=(ss,cut=false)=>{for(const sprite of ss?.battlerSprites?.()||[]){const player=sprite._rrStatePlayer;if(player&&cut)player.adapter.cut=true;player?.cancel();sprite._rrStatePlayer=null;sprite._rrStateOwner=null;if(cut)P.cutHeldAnimations(sprite);}};
    P.releaseTicket=ticket=>ticket.release?ticket.release():ticket.cancel?.();
    // A battler state's animations held over from its sequence: kept while the state lasts, then played out when the
    // state goes or the battler falls, hides or leaves (Sprite_Animation.release). One that ended on its own is dropped.
    P.updateHeldAnimations=(sprite,battler)=>{
        const held=sprite._rrHeldAnimations;if(!held?.size)return;
        const gone=!battler||battler.isDead?.()||battler.isHidden?.();
        for(const [key,entry] of [...held]){
            if(!entry.ticket.isPlaying()){held.delete(key);continue;}
            if(gone||!battler.isStateAffected?.(entry.stateId)){held.delete(key);P.releaseTicket(entry.ticket);}
        }
    };
    P.cutHeldAnimations=sprite=>{sprite._rrStateResume=null;const held=sprite._rrHeldAnimations;if(!held)return;for(const entry of held.values())entry.ticket.cancel?.();held.clear();};
    // Pictures a battler state left on its sprite go at the end of the battle.
    P.clearBattlerLayers=ss=>{for(const sprite of ss?.battlerSprites?.()||[]){for(const entry of sprite._rrLayers?.values()||[]){entry.graphic.removeFromParent();entry.graphic.destroy();}sprite._rrLayers=null;}};
    P.updateStates=ss=>{
        if(P.enginePlugins().states)return;
        for(const sprite of ss.battlerSprites?.()||[]){
            const battler=sprite._battler||sprite._actor||sprite._enemy;if(!battler)continue;
            // A state's sequence ends with its state, or the battler, even while it waits on its own animation (a loop).
            const owner=sprite._rrStateOwner;
            if(sprite._rrStatePlayer&&owner?.stateId>0&&(!battler.isStateAffected?.(owner.stateId)||battler.isDead?.()||battler.isHidden?.())){sprite._rrStatePlayer.cancel();sprite._rrStatePlayer=null;sprite._rrStateOwner=null;sprite._rrStateFinished=false;}
            // What a cut-short sequence had played is forgotten when its state goes: added again, the state starts it afresh.
            const resume=sprite._rrStateResume;if(resume&&(!battler.isStateAffected?.(resume.stateId)||battler.isDead?.()||battler.isHidden?.()))sprite._rrStateResume=null;
            P.updateHeldAnimations(sprite,battler);
            // A state added while nothing plays is looked at again: one with a sequence of its own starts it (it waited for
            // the battler's next change of motion).
            const stateKey=(battler._states||[]).join(',');if(sprite._rrStateKey!==stateKey){sprite._rrStateKey=stateKey;if(!sprite._rrStatePlayer)sprite._rrStateFinished=false;}
            if(BattleManager._reactorSequence?.adapter.owns(sprite)){sprite._rrStatePlayer?.cancel();sprite._rrStatePlayer=null;P.releaseKeptLoop(sprite,ss._reactorRoom);continue;}
            const identity=P.battlerIdentity(battler),state=battler._rrReaction||(sprite._rrStatePlayer&&!['idle','moving','input','ready','chant','guard','abnormal','sleep','dying','dead'].includes(sprite._rrStateName)?sprite._rrStateName:!sprite._rrEntered?'entry':P.battlerState(battler,sprite));
            const reaction=!!battler._rrReaction||!sprite._rrEntered;sprite._rrEntered=true;
            if(battler._rrReaction)delete battler._rrReaction;
            if(state!==sprite._rrStateName||reaction){sprite._rrStatePlayer?.cancel();sprite._rrStatePlayer=null;sprite._rrStateName=state;sprite._rrStateFinished=false;}
            if(!sprite._rrStatePlayer&&!sprite._rrStateFinished){
                const action=BattleManager._action,item=action?.item?.(),binding=item?P.settings[DataManager.isSkill(item)?'skills':'items']?.[item.id]:null;const resolved=B.resolveStateBinding(P.settings,P.sequences,identity.kind,identity.id,state,identity.classId,binding,(battler.states?.()||[]).map(s=>s.id));
                if(resolved){const manager={_spriteset:ss,_targets:[],_logWindow:BattleManager._logWindow,_rrStateOwner:{stateId:resolved.stateId,sequenceId:resolved.sequenceId}};sprite._rrStateOwner=manager._rrStateOwner;sprite._rrStatePlayer=new B.Player(resolved.sequence,P.adapter(manager,battler,[],true));}
                else sprite._rrStateFinished=true;
            }
            const player=sprite._rrStatePlayer;if(player){try{player.update();}catch(error){P.warn(error);player.cancel();}if(player.done){sprite._rrStatePlayer=null;sprite._rrStateFinished=!['idle','moving','input','ready','chant','guard','abnormal','sleep','dying','dead'].includes(state);}}
            // A looping motion kept from the last state sequence: a sequence playing now has it (and sets its own motion); with none, let go.
            if(sprite._rrKeptLoop&&!sprite._rrStatePlayer&&sprite._rrStateFinished)P.releaseKeptLoop(sprite,ss._reactorRoom);else if(sprite._rrStatePlayer&&!sprite._rrStatePlayer.done)delete sprite._rrKeptLoop;
        }
    };
    P.install=function(){
        if(P.installed)return;P.installed=true;P.installActionRules();P.installRoomAnchors();P.installSequenceAnimations();P.installBattlebackLoading();P.installPartyLimit();P.installRoomEvents?.();P.installPsychronicHud();P.installCommandWindowAnchor();P.installMogHudNames();
        for(const [Class,kind] of [[root.Sprite_Actor,'actors'],[root.Sprite_Enemy,'enemies']])if(Class){
            const updateBitmap=Class.prototype.updateBitmap;
            Class.prototype.updateBitmap=function(...args){
                const battler=this._actor||this._enemy;if(battler){
                    if(Reactor3D.isDatabaseSidecarReady&&!Reactor3D.isDatabaseSidecarReady()){const main=this._mainSprite||this;if(!main.bitmap)main.bitmap=new Bitmap(1,1);return;}
                    const spec=kind==='actors'?Reactor3D.actorSlotSpec(battler.actorId(),'battler'):Reactor3D.databaseModelSpec('enemies',battler.enemyId());
                    if(spec){const result=modelBitmapUpdates[kind].apply(this,args);if(this._reactorBattler?.ready)root.ReactorBattleRoomView.prepareMotions(this._reactorBattler);return result;}
                }
                return updateBitmap.apply(this,args);
            };
        }
        P.installGraphics();
        const escapeFail=BattleManager.onEscapeFailure;if(escapeFail)BattleManager.onEscapeFailure=function(...args){const result=escapeFail.apply(this,args);for(const actor of $gameParty.battleMembers())actor._rrReaction='escapeFail';return result;};
        const start=BattleManager.startAction,update=BattleManager.updateAction,end=BattleManager.endBattle;
        const beginCamera=manager=>{const ss=manager._spriteset;ss?._reactorRoom?.beginCinematicAction?.(ss.findTargetSprite(manager._subject)?._reactorRoomKey,(manager._targets||[]).map(b=>ss.findTargetSprite(b)?._reactorRoomKey).filter(Boolean));};
        // "%1 emerged!" and the preemptive/surprise lines are optional: BattlePresentation.json "startMessages": false skips them.
        const startMessages=BattleManager.displayStartMessages;
        if(startMessages)BattleManager.displayStartMessages=function(...args){if(P.settings?.startMessages===false)return;return startMessages.apply(this,args);};
        // "%1 has started to escape!" and the failure line are optional too: "escapeMessages": false escapes (or fails) without a message box.
        for(const name of ['displayEscapeSuccessMessage','displayEscapeFailureMessage']){const base=BattleManager[name];if(base)BattleManager[name]=function(...args){if(P.settings?.escapeMessages===false)return;return base.apply(this,args);};}
        const invoke=BattleManager.invokeAction,endAction=BattleManager.endAction;
        BattleManager.invokeAction=function(...args){this._spriteset?._reactorRoom?.cinematicImpact?.();return invoke.apply(this,args);};
        BattleManager.endAction=function(...args){try{return endAction.apply(this,args);}finally{this._spriteset?._reactorRoom?.endCinematicAction?.();}};
        // A hit that kills, in a room on Cinematic Cuts: the battle slows for a moment and the hit shot closes in.
        if(typeof Game_Action!=='undefined'){
            const apply=Game_Action.prototype.apply;
            Game_Action.prototype.apply=function(target){
                const alive=!!target&&typeof target.isAlive==='function'&&target.isAlive();
                const result=apply.apply(this,arguments);
                if(alive&&target.isDead()&&P.slowAllowed()){P.slowMotion(P.SLOW_KILL.scale,P.SLOW_KILL.frames);BattleManager._spriteset?._reactorRoom?.cinematicKill?.();}
                return result;
            };
        }
        // Effects slow with the battle: the effect player is stepped by the battle's speed (as ReactorFight.Director does on a map).
        if(typeof SceneManager!=='undefined'&&SceneManager.updateEffekseer){
            const updateEffekseer=SceneManager.updateEffekseer;
            SceneManager.updateEffekseer=function(){
                const scale=P.timeScale(),player=typeof Graphics!=='undefined'?Graphics.effekseer:null;
                if(scale>=1||!player||typeof player.update!=='function')return updateEffekseer.call(this);
                const own=Object.prototype.hasOwnProperty.call(player,'update'),update=player.update;
                player.update=function(frames){return update.call(this,(frames||1)*scale);};
                try{return updateEffekseer.call(this);}finally{if(own)player.update=update;else delete player.update;}
            };
        }
        const logStart=Window_BattleLog.prototype.startAction;
        Window_BattleLog.prototype.startAction=function(subject,action,targets){
            if(BattleManager._reactorStarting){this.displayAction(subject,action.item());return;}
            return logStart.call(this,subject,action,targets);
        };
        // PSYCHRONIC's action choice is the extension point; its remaining
        // battle rules and result resolver remain active.
        const choose=BattleManager.shouldUseActionSequence;
        if(choose)BattleManager.shouldUseActionSequence=function(action){return this._reactorStarting?false:choose.call(this,action);};
        BattleManager.startAction=function(){
            const subject=this._subject,action=subject?.currentAction();
            const sequence=action&&P.sequence(subject,action),problem=sequence&&P.compatibility();
            if(problem)P.warn(problem);
            if(!sequence||problem){const result=start.call(this);beginCamera(this);return result;}
            P.cancelStates(this._spriteset);this._reactorSequence?.cancel();this._reactorStarting=true;
            try{start.call(this);}finally{this._reactorStarting=false;}
            const adapter=P.adapter(this,subject,this._targets.slice());adapter.hitPolicy=sequence.hitPolicy;
            // A sequence that fails its checks once its called routines are put in (two hits, none) plays as the stock action instead of stopping the battle.
            try{this._reactorSequence=new B.Player(sequence,adapter);}catch(error){P.warn(error);adapter.cleanup?.(true);this._reactorSequence=null;}
            beginCamera(this);
        };
        BattleManager.updateAction=function(){
            const player=this._reactorSequence;
            if(!player)return update.call(this);
            // A step that throws (a typo in Run Script, a number that is not one) ends the sequence, and the action goes on
            // as one with no sequence does: its targets still take it. It ended the action there, so the skill cost its MP
            // and did nothing, each time it was used.
            try{if(player.adapter.pendingImpact){player.adapter.resolveNext();return;}player.update(1);}catch(error){P.warn(error);player.cancel();this._reactorSequence=null;return;}
            if(player.done&&!player.adapter.pendingImpact){this._reactorSequence=null;this.endAction();}
        };
        BattleManager.endBattle=function(...args){P.cancelStates(this._spriteset,true);this._spriteset?._reactorRoom?.endCinematicAction?.();this._reactorSequence?.cancel();this._reactorSequence=null;return end.apply(this,args);};
        const force=BattleManager.forceAction;
        BattleManager.forceAction=function(...args){this._spriteset?._reactorRoom?.endCinematicAction?.();if(this._reactorSequence){this._reactorSequence.cancel();this._targets=[];}this._reactorSequence=null;return force.apply(this,args);};
        const create=Scene_Battle.prototype.create,ready=Scene_Battle.prototype.isReady,terminate=Scene_Battle.prototype.terminate;
        // Slow motion: the battle's own update on a share of the frames (`P.timeScale`), as a battle on the map slows.
        // Battlers, their sequences, the damage numbers and the room's camera slow together; sound does not. The room
        // is told how far between two updates each refresh stands (`slowScale`, `slowSkipped`), and draws it there.
        const sceneUpdate=Scene_Battle.prototype.update;
        Scene_Battle.prototype.update=function(){
            const room=this._spriteset?._reactorRoom;
            if(!room){P.resetSlow();return sceneUpdate.apply(this,arguments);}
            const scale=P.rampSlow();
            room.slowScale=scale;
            if(scale>=1){P._clock=0;room.slowSkipped=0;return sceneUpdate.apply(this,arguments);}
            P._clock+=scale;
            if(P._clock>=1){P._clock-=1;room.slowSkipped=0;return sceneUpdate.apply(this,arguments);}
            room.slowSkipped=(room.slowSkipped||0)+1;
        };
        Scene_Battle.prototype.create=function(){
            // (The map the battle starts on, `mapId` -1, is this map: P.resolveRoom.)
            const config=P.resolveRoom(P.settings.troops?.[$gameTroop._troopId]);
            // A room with no map chosen yet is no room: the battle keeps its battleback.
            this._reactorUsesBattleRoom=config?.type==='room'&&config.mapId>0;
            const previous=P._creatingBattleRoom;P._creatingBattleRoom=this._reactorUsesBattleRoom;
            try{create.call(this);}finally{P._creatingBattleRoom=previous;}
            this._reactorRoomLoading=false;
            if(config?.type==='room'&&config.mapId>0){this._reactorRoomLoading=true;this._reactorRoomToken={};const token=this._reactorRoomToken;
                P.createRoom(this,config,token).catch(P.warn).finally(()=>{if(this._reactorRoomToken===token)this._reactorRoomLoading=false;});}
            else P.dropAhead();
        };
        Scene_Battle.prototype.isReady=function(){return !this._reactorRoomLoading&&ready.call(this);};
        Scene_Battle.prototype.terminate=function(){P.resetSlow();P.dropCarried(this._spriteset);P.cancelStates(this._spriteset,true);P.clearBattlerLayers(this._spriteset);this._reactorRoomToken=null;{const holder=this._spriteset?._reactorRoomSprite;if(holder?._rrPass){holder._rrPass.removeFromParent();holder._rrPass.destroy();holder._rrPass=null;holder._rrPassGeneration=-1;}}this._spriteset?._reactorRoom?.dispose();if(typeof Reactor3D!=='undefined')Reactor3D.StandingMap?.settle();BattleManager._reactorSequence?.cancel();BattleManager._reactorSequence=null;return terminate.call(this);};
        const updateSprites=Spriteset_Battle.prototype.update;
        Spriteset_Battle.prototype.update=function(){updateSprites.call(this);P.updateStates(this);if(this._reactorRoom){P.updateCarried(this);P.updateRoom(this);}else for(const update of this._rrSequenceVisualUpdates||[])update();};
        PluginManager.registerCommand('RPGReactor','BattleSequenceSkip',()=>{const player=BattleManager._reactorSequence;if(player){player.skip();while(player.adapter.pendingImpact)player.adapter.resolveNext();}});
        PluginManager.registerCommand('RPGReactor','BattleRoomCamera',function(args){const room=SceneManager._scene?._spriteset?._reactorRoom;if(room){Object.assign(room.settings.camera,room.cameraState());room.settings.cameraSource='custom';for(const key of ['x','y','z','yaw','pitch','distance'])if(args[key]!==undefined&&Number.isFinite(Number(args[key])))room.settings.camera[key]=Number(args[key]);}});
    };
    /**
     * The models a battle may throw or hold, asked for before the fight so
     * the first throw does not fly for its twenty frames while a 10 MB model
     * is still loading and never appears. Every model a sequence names
     * outright, every party weapon's bound model, and the bound model of
     * every skill and item the party can use; the loader caches templates,
     * so a model is read once for the whole game.
     */
    P.preloadBattleModels=function(priorityOnly){
        const R=root.Reactor3D;if(!R?.loadModel)return;
        const prioritySpecs=[],deferredSpecs=[],seen=new Set();
        const add=(spec,urgent)=>{if(!spec?.name)return;const key=[spec.name,spec.ext,spec.file].join('|');if(seen.has(key))return;seen.add(key);(urgent?prioritySpecs:deferredSpecs).push(spec);};
        // Prioritize troop enemy models and party battler/weapon models first so the worker pool isn't blocked by unused sequence models (e.g. 10 MB Black Hole).
        const troopMembers=typeof $gameTroop!=='undefined'&&$gameTroop?.members?$gameTroop.members():[];
        if(R.databaseModelSpec){
            for(const enemy of troopMembers)add(R.databaseModelSpec('enemies',enemy.enemyId()),true);
        }
        const actorList=typeof $gameParty!=='undefined'&&$gameParty?.battleMembers?$gameParty.battleMembers():[];
        for(const actor of actorList){
            if(R.actorSlotSpec&&typeof actor.actorId==='function')add(R.actorSlotSpec(actor.actorId(),'battler'),true);
            if(R.databaseModelSpec)for(const weapon of actor.weapons?.()||[])add(R.databaseModelSpec('weapons',weapon.id),true);
        }
        // Only preload sequence models referenced by sequences reachable from the active party, troop, or defaults (fallback to all when settings are absent).
        const st=P.settings;
        const hasBindings=Boolean(st&&['actors','classes','weapons','skills','items','enemies'].some(k=>st[k]&&Object.keys(st[k]).length>0));
        if(hasBindings){
            const seqIds=new Set(),collectEntry=entry=>{
                if(!entry||typeof entry!=='object')return;
                if(entry.sequenceId>0)seqIds.add(Number(entry.sequenceId));
                if(entry.phases&&typeof entry.phases==='object')for(const id of Object.values(entry.phases))if(Number(id)>0)seqIds.add(Number(id));
                if(entry.states&&typeof entry.states==='object')for(const id of Object.values(entry.states))if(Number(id)>0)seqIds.add(Number(id));
            };
            if(st.defaults)for(const v of Object.values(st.defaults))collectEntry(typeof v==='number'?{sequenceId:v}:v);
            const enemiesData=typeof $dataEnemies!=='undefined'?$dataEnemies:null;
            for(const actor of actorList){
                if(typeof actor.actorId==='function')collectEntry(st.actors?.[actor.actorId()]);
                collectEntry(st.classes?.[actor.currentClass?.()?.id]);
                for(const weapon of actor.weapons?.()||[])collectEntry(st.weapons?.[weapon.id]);
                for(const skill of actor.skills?.()||[])collectEntry(st.skills?.[skill.id]);
            }
            for(const item of (typeof $gameParty!=='undefined'&&$gameParty?.items?$gameParty.items():[]))collectEntry(st.items?.[item.id]);
            for(const enemy of troopMembers){
                collectEntry(st.enemies?.[enemy.enemyId()]);
                for(const act of enemiesData?.[enemy.enemyId()]?.actions||[])collectEntry(st.skills?.[act.skillId]);
            }
            const visitedSeq=new Set(),walkSeq=id=>{
                if(!id||visitedSeq.has(id))return;visitedSeq.add(id);
                const sequence=(P.sequences||[]).find(s=>s&&Number(s.id)===id);
                for(const step of sequence?.steps||[]){
                    if(!step)continue;
                    if(['weapon','projectile'].includes(step.type)&&step.model?.name)add(R.normalizeModelSpec?R.normalizeModelSpec(step.model):step.model,false);
                    if(step.type==='call'&&Number(step.sequenceId)>0)walkSeq(Number(step.sequenceId));
                }
            };
            for(const id of seqIds)walkSeq(id);
        }else{
            for(const sequence of P.sequences||[])for(const step of sequence?.steps||[])if(step&&['weapon','projectile'].includes(step.type)&&step.model?.name)add(R.normalizeModelSpec?R.normalizeModelSpec(step.model):step.model,false);
        }
        if(R.databaseModelSpec){
            for(const actor of actorList)for(const skill of actor.skills?.()||[])add(R.databaseModelSpec('skills',skill.id),false);
            for(const item of (typeof $gameParty!=='undefined'&&$gameParty?.items?$gameParty.items():[]))add(R.databaseModelSpec('items',item.id),false);
        }
        for(const spec of prioritySpecs)Promise.resolve(R.loadModel(spec.name,spec.ext,spec.file,spec.texture)).catch(P.warn);
        if(!priorityOnly&&deferredSpecs.length){
            if(typeof setTimeout==='function'&&typeof SceneManager!=='undefined'){
                if(P._deferredPreloadTimer){clearTimeout(P._deferredPreloadTimer);P._deferredPreloadTimer=null;}
                let di=0;
                const loadNextDeferred=()=>{
                    P._deferredPreloadTimer=null;
                    if(!(SceneManager._scene instanceof Scene_Battle))return;
                    if(di>=deferredSpecs.length)return;
                    const spec=deferredSpecs[di++];
                    Promise.resolve(R.loadModel(spec.name,spec.ext,spec.file,spec.texture)).catch(P.warn).finally(()=>{
                        if(di<deferredSpecs.length)P._deferredPreloadTimer=setTimeout(loadNextDeferred,500);
                    });
                };
                P._deferredPreloadTimer=setTimeout(loadNextDeferred,4000);
            }else{
                for(const spec of deferredSpecs)Promise.resolve(R.loadModel(spec.name,spec.ext,spec.file,spec.texture)).catch(P.warn);
            }
        }
    };
    /**
     * A troop's Battle Room on the map the battle starts on (`mapId` -1; owner, 2026-12-11: "an option for a classic
     * battle on the current map"): this map, its events where they stand now (the one that started the battle and any
     * erased are gone), and the layout the troop keeps for that event on that map (`places["map:event"]`, set up in
     * Database › Troops), else one round the player as it faces (ReactorBattleData.hereLayout).
     * Any other room comes back as it is.
     */
    P.resolveRoom=function(config){
        if(!config||config.type!=='room'||Number(config.mapId)!==-1)return config;
        if(typeof $gameMap==='undefined'||!$gameMap||!($gameMap.mapId()>0)||typeof $gamePlayer==='undefined'||!$gamePlayer)return null;
        const out=JSON.parse(JSON.stringify(config)),mapId=$gameMap.mapId(),from=BattleManager._rrFrom||{},R=root.Reactor3D;
        out.mapId=mapId;out.here=true;delete out.places;
        out.liveEvents={};
        for(const event of $gameMap.events())out.liveEvents[event.eventId()]={x:event._realX,y:event._realY,d:event.direction(),gone:!!event._erased||(from.map===mapId&&from.event===event.eventId())};
        const place=config.places&&config.places[mapId+':'+(from.map===mapId?from.event||0:0)];
        if(place&&Number(place.mapId)===mapId){for(const key of ['camera','actors','enemies','cameraSource'])if(place[key]!==undefined)out[key]=JSON.parse(JSON.stringify(place[key]));return out;}
        const ground=(x,y)=>{try{const g=R&&R.groundHeightAt&&typeof $dataMap!=='undefined'?R.groundHeightAt($dataMap,x+.5,y+.5):0;return Number.isFinite(g)?g:0;}catch(error){return 0;}};
        const enemySizes=$gameTroop.members().map(enemy=>{let spec=null;try{spec=R&&R.databaseModelSpec?R.databaseModelSpec('enemies',enemy.enemyId()):null;}catch(error){spec=null;}return spec&&spec.size>0?spec.size:2;});
        const layout=root.ReactorBattleData.hereLayout({x:$gamePlayer.x,y:$gamePlayer.y,d:$gamePlayer.direction(),actors:$gameParty.battleMembers().length,enemySizes,ground,camera:out.camera});
        out.actors=layout.actors;out.enemies=layout.enemies;out.camera=layout.camera;
        out.cameraSource='custom';
        return out;
    };
    /**
     * A 3D Battle Room is begun while the map's transition into the battle still plays (Scene_Map.launchBattle): the
     * fighters, what they carry and their programs, and for a room on a map of its own that map's world too, a few
     * milliseconds a frame. The battle takes it as far as it has come (createRoom). It had all been made after the
     * transition, behind a black screen. (WebGPU: WebGL has no way to ready programs beside the map.)
     */
    P.ahead=null;
    P.beginAhead=function(){
        P.dropAhead();
        const R=root.Reactor3D;if(!R?.isWebGPU?.()||!R.isLoaded?.()||!R.acquireViewport?.()?.isWebGPU?.()||R.battleRoomShared===false)return;
        const config=P.resolveRoom(P.settings?.troops?.[$gameTroop?._troopId]);
        if(config?.type!=='room'||!(config.mapId>0)||config.projection==='2d')return;
        const ahead=P.ahead={key:P.aheadKey(config),room:null,work:null,failed:false};
        ahead.work=P.buildAhead(ahead,config).catch(error=>{ahead.failed=true;P.warn(error);});
    };
    P.aheadKey=config=>[$gameTroop._troopId,config.mapId,!!config.here].join(':');
    P.dropAhead=function(){const ahead=P.ahead;P.ahead=null;if(ahead){ahead.failed=true;ahead.room?.dispose();}};
    P.buildAhead=async function(ahead,config){
        // (After the frame that starts the transition, which has the picture of the map to cut up.)
        await new Promise(done=>setTimeout(done,30));if(ahead.failed)return;
        const R=root.Reactor3D,map=config.here?$dataMap:await P.roomMap(config.mapId);if(ahead.failed)return;
        const room=ahead.room=new ReactorBattleRoomView(map,$dataTilesets[map.tilesetId],JSON.parse(JSON.stringify(config)),P.assets);
        room.ahead=true;
        if(config.here)room.shelf();else await room.build();
        const carried=[];
        for(const [group,members] of [['actor',$gameParty.battleMembers()],['enemy',$gameTroop.members()]])for(let i=0;i<members.length;i++){
            await room.breathe();if(room.disposed)return;
            const spec=P.battlerModel(members[i]);
            if(spec)await room.addModel(group+':'+i,spec,{...B.position(room.settings,group==='actor'?'actors':'enemies',i),layer:group==='actor'?1:0});
            if(P.settings?.carryWeapons!==false&&!members[i].isDead?.())for(let hand=0;hand<2;hand++){const want=P.carryStep(members[i],hand),held=want&&R.databaseModelSpec('weapons',want.weaponId);if(held)carried.push(held);}
        }
        for(let i=0;i<carried.length;i++){await room.breathe();if(room.disposed)return;await room.addModel('ahead:'+i,carried[i],{x:0,y:0,z:0});}
        // (Once the battle has it, its own warming does the rest: warmArrival.)
        while(!room.hurry&&!room.disposed&&!R.WebGPU.Warmup.ahead(room.renderer,room.scene,room.camera))await room.breathe();
    };
    /** The room begun for this battle, finished as far as it goes, or null. */
    P.takeAhead=async function(config){
        const ahead=P.ahead;if(!ahead)return null;
        if(!ahead.room||ahead.key!==P.aheadKey(config)){P.dropAhead();return null;}
        P.ahead=null;ahead.room.hurry=true;await ahead.work;
        if(ahead.failed||ahead.room.disposed){ahead.room.dispose();return null;}
        const room=ahead.room;room.settings=JSON.parse(JSON.stringify(config));
        // What no fighter turns out to carry is not seen.
        for(const [key,record] of room.models)if(key.startsWith('ahead:')&&record.object)record.object.visible=false;
        return room;
    };
    P.battlerModel=battler=>battler.isActor()?Reactor3D.actorSlotSpec(battler.actorId(),'battler'):Reactor3D.databaseModelSpec('enemies',battler.enemyId());
    P.roomMap=async function(mapId){
        const name='data/Map'+String(mapId).padStart(3,'0'),map=await P.json(name+'.json');
        map.reactor3d=await P.json(name+'.r3d.json',true)||{};return map;
    };
    P.createRoom=async function(scene,config,token){
        const begun=await P.takeAhead(config);
        if(scene._reactorRoomToken!==token){begun?.dispose();return;}
        const reuseCurrent=Boolean(config.here&&typeof $dataMap!=='undefined'&&$dataMap&&typeof $gameMap!=='undefined'&&$gameMap&&$gameMap.mapId()===config.mapId);
        let map;
        if(reuseCurrent){const base=Reactor3D?.PROP_EVENT_BASE||10000;map={...$dataMap,events:($dataMap.events||[]).map(e=>e&&(e.id>=base||e._reactorProp)?null:e)};}
        else map=begun?begun.map:await P.roomMap(config.mapId);
        Reactor3D.ensureLoaded();const until=Date.now()+20000;while(!Reactor3D.isLoaded()){if(Date.now()>until)throw Error('3D libraries did not load');await new Promise(r=>setTimeout(r,30));}
        if(scene._reactorRoomToken!==token){begun?.dispose();return;}
        // Fought on the map being played: in its own world, as it stands (Reactor3D.StandingMap), where there is one.
        const standing=reuseCurrent&&config.projection!=='2d'&&Reactor3D.battleRoomShared!==false&&Reactor3D.StandingMap?Reactor3D.StandingMap.take():null;
        if(standing)map=$dataMap;
        const room=begun||new ReactorBattleRoomView(map,$dataTilesets[map.tilesetId],JSON.parse(JSON.stringify(config)),P.assets);
        const built=!!begun&&!!begun.world;room.ahead=false;
        room.map=map;room.standing=standing;
        P.preloadBattleModels();
        // (A world built beside the map's: its reflections start now, as a new map's do.)
        if(built&&Reactor3D.Reflections){room.hostReflections=Reactor3D.Reflections.wanted;Reactor3D.Reflections.reset();Reactor3D.Reflections.wanted=!!room.shines;}
        try{if(!built)await room.build();if(scene._reactorRoomToken!==token){room.dispose();return;}
            if(Reactor3D?.ShaderWarmup){const now=typeof performance!=='undefined'?performance.now():Date.now();Reactor3D.ShaderWarmup.unseenUntil=Math.max(Reactor3D.ShaderWarmup.unseenUntil||0,now+2500);}
            const ss=scene._spriteset;room.resize(Graphics.width,Graphics.height);
            // A room on the game's context is shown by its view's pass sprite, held in a container that stays at the
            // screen's own scale (room points are turned into screen points through it); one on its own canvas is
            // copied into a bitmap.
            const sprite=room.view?new PIXI.Container():new Sprite(new Bitmap(Graphics.width,Graphics.height));ss._baseSprite.addChildAt(sprite,Math.max(0,ss._baseSprite.children.indexOf(ss._battleField)));
            if(room.view)P.showRoomPass(sprite,room);
            ss._reactorRoom=room;ss._reactorRoomSprite=sprite;P.setupRoomEvents?.(room,ss);
            for(const bg of [ss._backgroundSprite,ss._back1Sprite,ss._back2Sprite])if(bg)bg.visible=false;
            if(room.view&&room.view.isWebGPU?.()){
                if(ss._blackScreen)ss._blackScreen.visible=false;
                if(Reactor3D.WebGPU){
                    Reactor3D.WebGPU.ensureDirectComposite(room.view,Reactor3D.GUEST_SLOT);
                    // Pre-mount battler models and warm battle-room + battler pipelines & off-thread ImageBitmaps
                    // asynchronously behind the dark battle fade so battle Frame 1 renders smoothly with zero freeze!
                    // Bind Sprite_Actor._actor/_battler before pre-mounting (RPG Maker MZ normally defers updateActors()
                    // until the first live Spriteset_Battle.update(), which left all 7 party actors & carried weapons
                    // unmounted until after Scene_Battle.start!).
                    try{ss.updateActors?.();}catch(_){}
                    const battlerLoads=[];
                    for(const bSprite of ss.battlerSprites?.()||[]){
                        const battler=bSprite._battler;if(!battler)continue;
                        const actor=battler.isActor(),index=actor?$gameParty.battleMembers().indexOf(battler):battler.index();
                        const key=(actor?'actor:':'enemy:')+index;
                        bSprite._reactorRoomKey=key;
                        if(!bSprite._reactorRoomPosition)bSprite._reactorRoomPosition={...B.position(room.settings,actor?'actors':'enemies',index),layer:actor?1:0};
                        const spec=P.battlerModel(battler);
                        if(spec)battlerLoads.push(Promise.resolve(room.addModel(key,spec,bSprite._reactorRoomPosition)).catch(()=>{}));
                    }
                    if(battlerLoads.length){
                        await Promise.race([Promise.all(battlerLoads),new Promise(r=>setTimeout(r,2200))]);
                    }
                    if(scene._reactorRoomToken!==token||room.disposed)return;
                    // Also pre-mount carried weapons and solve initial hand grips behind the dark battle fade
                    // so Frame 1 doesn't mount 8 weapons + solve 8 voxel hand grips + compile weapon shaders live!
                    try{
                        P.updateCarried(ss);
                        const wWaitStart=performance.now();
                        while((performance.now()-wWaitStart)<1000&&scene._reactorRoomToken===token&&!room.disposed){
                            let pendingW=false;
                            for(const r of room.models.values())if(r&&!r.object){pendingW=true;break;}
                            if(!pendingW)break;
                            await new Promise(r=>setTimeout(r,16));
                        }
                        P.updateCarried(ss);
                    }catch(_){}
                    if(scene._reactorRoomToken!==token||room.disposed)return;
                    if(Reactor3D.WebGPU.Warmup&&room.renderer&&room.scene&&room.camera){
                        try{room.aim?.();}catch(_){}
                        const wStart=performance.now();
                        while((performance.now()-wStart)<2200&&scene._reactorRoomToken===token&&!room.disposed){
                            const done=Reactor3D.WebGPU.Warmup.warmArrival(room.renderer,room.scene,room.camera,36.0);
                            if(done)break;
                            await new Promise(r=>setTimeout(r,16));
                        }
                        // Perform one hidden warm render behind the dark battle fade and wait briefly for Dawn's GPU queue
                        // to finish flushing so all battle textures, uniform buffers, and GPURenderBundles settle BEFORE
                        // Scene_Battle.start fades in (0 ms Frame 1 SwapBuffers stall!).
                        if(scene._reactorRoomToken===token&&!room.disposed){
                            try{
                                room.render();
                                const q=room.renderer&&room.renderer.backend&&room.renderer.backend.device&&room.renderer.backend.device.queue;
                                if(q&&typeof q.onSubmittedWorkDone==='function'){
                                    await Promise.race([q.onSubmittedWorkDone(),new Promise(r=>setTimeout(r,400))]);
                                }
                            }catch(_){}
                        }
                    }
                }
            }
        }catch(error){room.dispose();const ss=scene._spriteset;if(ss?._reactorRoom===room){ss._reactorRoom=null;const sprite=ss._reactorRoomSprite;sprite?.removeFromParent();sprite?.bitmap?.destroy();sprite?._rrPass?.destroy();sprite?.destroy();ss._reactorRoomSprite=null;}throw error;}
    };
    /**
     * The game canvas's context came back after a loss: the room is built again
     * as at the start of the battle. A room carried over draws some of its world
     * wrong on the new context.
     */
    P.rebuildRoom=function(scene){
        const ss=scene&&scene._spriteset,old=ss&&ss._reactorRoom,config=old&&old.settings&&old.settings.here?old.settings:P.settings.troops?.[$gameTroop._troopId];
        if(!old||config?.type!=='room'||!(config.mapId>0))return;
        // Weapons carried belong to the old room: updateCarried shows them in the new one.
        P.dropCarried(ss);
        if(typeof root!=='undefined'&&root.Reactor3D?.ShaderWarmup){const now=typeof performance!=='undefined'?performance.now():Date.now();root.Reactor3D.ShaderWarmup.unseenUntil=Math.max(root.Reactor3D.ShaderWarmup.unseenUntil||0,now+2500);}
        scene._reactorRoomToken={};const token=scene._reactorRoomToken;
        old.dispose();ss._reactorRoom=null;
        // (A standing world draws wrong on the new context too: this room is built on its own.)
        {const S=Reactor3D.StandingMap;if(S?.parked)S.drop(S.parked);}
        const sprite=ss._reactorRoomSprite;sprite?.removeFromParent();sprite?._rrPass?.destroy();sprite?.destroy();ss._reactorRoomSprite=null;
        P.createRoom(scene,config,token).catch(P.warn);
    };
    if(root.Reactor3D?.contextRestoredHandlers)root.Reactor3D.contextRestoredHandlers.push(()=>{const scene=typeof SceneManager!=='undefined'?SceneManager._scene:null;if(scene&&scene._spriteset?._reactorRoom)P.rebuildRoom(scene);});
    // An actor who falls goes over and lies where it stood, and gets up when it is brought back: its model has no
    // defeated motion of its own unless a sequence gives it one. (An enemy goes as its Collapse Effect says: only
    // Corpse leaves it lying, as far over as its sprite is, `liePose`.)
    P.FALL_FRAMES=18;
    P.fallPose=function(room,key,battler){
        const record=room.models.get(key);if(!record?.object)return;
        const dead=typeof battler.isDead==='function'&&battler.isDead();
        const was=record.fall||0;
        record.fall=dead?Math.min(P.FALL_FRAMES,was+1):Math.max(0,was-2);
        if(!record.fall)return;
        const t=record.fall/P.FALL_FRAMES;
        P.liePose(room,key,t*t*(3-2*t));
    };
    /** A room model `amount` of the way down (0 standing, 1 flat). Asked after `room.place`, which stands it up each frame. */
    P.liePose=function(room,key,amount){
        const record=room.models.get(key);if(!record?.object||!(amount>0))return;
        // As on the map (Reactor3D's lying pose): over backward about its own side.
        record.object.rotateX(-Math.min(1,amount)*Math.PI/2);
    };
    /** Where a flat picture is drawn in a room when it lies `amount` of the way down: turned onto its side, resting on the floor it stood on. */
    P.lieBillboard=function(position,frame,tall,amount){
        const lie=Math.max(0,Math.min(1,amount||0)),turn=(position.rotateZ||0),wide=tall*frame.width/Math.max(1,frame.height);
        return {...position,rotateZ:turn-(root.Sprite_Enemy?.CORPSE_TURN??-1)*90*lie,z:(position.z||0)-lie*(tall-wide)/2};
    };
    /**
     * A battler (or a room event) drawn by its battle room, as a picture or a model there, draws nothing of
     * its own: its flat sprite holds the empty texture for good. Its frame changes every few updates (the
     * motion's cells), and a sprite builds itself a new texture for each (Sprite._refresh); here a change only
     * moves its pivot, as it would have, so nothing is made and nothing is left behind.
     */
    P.drawnInRoom=function(sprite){
        if(!sprite)return;
        if(sprite._reactorDrawnInRoom){if(sprite.texture!==PIXI.Texture.EMPTY)sprite.texture=PIXI.Texture.EMPTY;return;}
        sprite._reactorDrawnInRoom=true;
        const own=sprite.texture;
        sprite.texture=PIXI.Texture.EMPTY;
        if(own&&own.__rrSpriteOwned&&!own.destroyed)own.destroy();
        sprite._refresh=P.roomSpriteRefresh;
    };
    /** Sprite._refresh for a sprite drawn by its battle room: the pivot its frame gives it, and no texture. */
    P.roomSpriteRefresh=function(){
        const base=this._bitmap?this._bitmap.baseTexture:null,bw=base?base.width:0,bh=base?base.height:0;
        const frameX=Math.floor(this._frame.x),frameY=Math.floor(this._frame.y);
        this.pivot.x=frameX-Math.min(Math.max(frameX,0),bw);this.pivot.y=frameY-Math.min(Math.max(frameY,0),bh);
    };
    P.updateRoom=function(ss){
        const room=ss._reactorRoom;if(room.disposed)return;
        room.aim();const live=new Set();
        for(const sprite of ss.battlerSprites()){
            const battler=sprite._battler;if(!battler)continue;
            const actor=battler.isActor(),index=actor?$gameParty.battleMembers().indexOf(battler):battler.index();
            const key=(actor?'actor:':'enemy:')+index;live.add(key);
            sprite._reactorRoomKey=key;
            if(!sprite._reactorRoomPosition)sprite._reactorRoomPosition={...B.position(room.settings,actor?'actors':'enemies',index),layer:actor?1:0};
            const p=P.walkInRoom(sprite,room);
            const spec=actor?Reactor3D.actorSlotSpec(battler.actorId(),'battler'):Reactor3D.databaseModelSpec('enemies',battler.enemyId());
            const main=sprite._mainSprite||sprite;
            // One that dissolved as it fell (Ash, Ember, Wisp, Shatter) and is alive again is built anew: its model stayed hidden for the rest of the battle.
            if(spec&&room.models.get(key)?.dissolve&&battler.isAlive?.())room.remove(key);
            if(spec){if(room.billboards.has(key))room.remove(key);const ex=room.models.get(key);if(!ex||!['name','ext','file','texture','size','scale','variant'].every(k=>ex.spec[k]===spec[k]))room.addModel(key,spec,p);room.place(key,p);if(actor)P.fallPose(room,key,battler);else P.liePose(room,key,sprite._corpse);}
            else {if(room.models.has(key))room.remove(key);}
            // A battler's Scale and Mirror (Battler Options) hold in a room as in a flat battle; the editor's sequence preview draws them the same way.
            if(!spec&&main.bitmap?.isReady()){const graphic=P.graphicFor(battler),tall=Math.max(.5,main._frame.height/48)*Math.max(.1,Math.min(10,graphic?.scale||1));room.billboard(key,main.bitmap.canvas,main._frame,{...P.lieBillboard(p,main._frame,tall,actor?0:sprite._corpse),flipX:(actor?p.facing>0:p.facing<0)!==!!graphic?.mirror},tall,main.bitmap);}
            const record=room.models.get(key)||room.billboards.get(key);
            if(record?.object)P.mirrorSpriteLook(sprite,battler,record);
            const projected=P.roomScreenPosition(sprite);if(projected){sprite.x=projected.x;sprite.y=projected.y;}
            P.drawnInRoom(main);
        }
        for(const key of [...room.models.keys(),...room.billboards.keys()])if(!key.startsWith('prop:')&&!key.startsWith('event:')&&!key.startsWith('extra:')&&!live.has(key))room.remove(key);
        P.updateRoomEvents?.(room);
        // Drawn once for the frame shown (a tick catching up updates several times), else at once.
        ss._reactorRoomDirty=true;room.owed=(room.owed||0)+1;if(!(typeof Graphics!=='undefined'&&Graphics._reactorBeforeRender))P.flushRoom(ss);
    };
    /**
     * The view's pass sprite for a room on the game's context, inside `holder`: made when there is none, and again
     * when the view's passes were (a new render scale from Auto quality, a resize), as the map's own pass sprites are.
     */
    P.showRoomPass=function(holder,room){
        const generation=room.passGeneration();
        if(holder._rrPass&&holder._rrPassGeneration===generation)return;
        const old=holder._rrPass;
        if(old){old.removeFromParent();old.destroy();}
        holder._rrPass=room.passSprite(Graphics.width,Graphics.height);holder._rrPassGeneration=generation;
        holder.addChild(holder._rrPass);
    };
    /** The room's picture for the frame: rendered, its battlers' bounds published, copied onto the battle's sprite. */
    P.flushRoom=function(ss){
        const room=ss._reactorRoom;if(!room||room.disposed||!ss._reactorRoomSprite)return;
        // A refresh with no update: the room drawn again at this refresh's moment (BattleRoomView.renderBetween).
        if(!ss._reactorRoomDirty){if(room.renderBetween?.())P.showRoomPass(ss._reactorRoomSprite,room);return;}
        ss._reactorRoomDirty=false;
        room.render();for(const sprite of ss.battlerSprites())if(sprite._reactorRoomKey)P.publishRoomBounds(sprite,room,sprite._reactorRoomKey);
        const sprite=ss._reactorRoomSprite;
        if(room.view){P.showRoomPass(sprite,room);return;}
        const bitmap=sprite.bitmap;bitmap.context.drawImage(room.renderer.domElement,0,0);bitmap.baseTexture.update();
    };
    /**
     * The battle screen is drawn on every refresh, as a map is, not only on the refreshes that ran an update: the
     * frame counter (F2) then shows what a frame of the battle costs, where it stood at 60 whatever the machine had
     * to spare (owner, 2026-11-11). Updates stay at 60 a second. A Battle Room draws its picture again at the
     * refresh's own moment (`flushRoom`); a flat battle's composite is drawn again as the last update left it.
     * Not where the frames are rounded to the game's 60 (`SceneManager.trueSpeed` false) or the pacing is off.
     */
    P.EVERY_REFRESH=true;
    P.drawsEveryRefresh=function(){
        if(!P.EVERY_REFRESH||typeof SceneManager==='undefined'||typeof Scene_Battle==='undefined'||!(SceneManager._scene instanceof Scene_Battle))return false;
        const pacing=typeof Graphics!=='undefined'?Graphics.FramePacing:null;
        return !!pacing&&pacing.enabled!==false&&SceneManager.trueSpeed!==false;
    };
    if(typeof Graphics!=='undefined'&&Graphics._reactorEveryRefresh)Graphics._reactorEveryRefresh.add(P.drawsEveryRefresh);
    if(typeof Graphics!=='undefined'&&Graphics._reactorBeforeRender)Graphics._reactorBeforeRender.add(()=>{const ss=typeof SceneManager!=='undefined'&&SceneManager._scene?SceneManager._scene._spriteset:null;if(ss&&ss._reactorRoom)P.flushRoom(ss);});
})(globalThis);
