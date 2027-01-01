/* Shared database controls for opt-in battle presentation. All edits stay in the database working copy. */
class BattlePresentationEditor {
    constructor(parent) { this.parent=parent;this.db=parent.databaseManager;this.views=new Set(); }
    message(source, params) { return {source, params}; }
    text(value) { const {source,params}=typeof value==='object'?value:{source:String(value)};return window.I18n?I18n.formatText(source,params):source.replace(/\{(\w+)\}/g,(token,key)=>params?.[key]??token); }
    setText(element,value,raw=false) {
        if(raw){element.setAttribute('data-rr-i18n-skip','');element.textContent=String(value);return;}
        const {source,params}=typeof value==='object'?value:{source:String(value)};
        element.setAttribute('data-i18n-text-source',source);
        if(params)element.setAttribute('data-i18n-text-params',JSON.stringify(params));else element.removeAttribute('data-i18n-text-params');
        element.textContent=this.text(value);
    }
    cameraLabel(mode) { return {fixed:'Free Camera',isometric:'Isometric',thirdPerson:'Third Person',firstPerson:'First Person',topDown:'Top Down',cinematic:'Cinematic Cuts'}[mode]||mode; }
    changed() { this.db.mutationGeneration++;this.parent.updateStatus(this.text('Modified')); }
    settings() { return this.db.data.battlePresentation ||= ReactorBattleData.empty(); }
    element(tag,classes,text,raw=false) { const e=document.createElement(tag);e.className=classes||'';if(text!==undefined)this.setText(e,text,raw);return e; }
    // An entry is [id, name, raw], or { group, options } for a labelled group of them.
    select(options,value,onChange) {const s=this.element('select','database-field-value');const add=(host,[id,name,raw])=>{const o=this.element('option','',name,raw);o.value=id;host.append(o);};for(const entry of options){if(entry&&!Array.isArray(entry)&&entry.group){const g=this.element('optgroup');g.label=this.text(entry.group);entry.options.forEach(o=>add(g,o));s.append(g);}else add(s,entry);}s.value=String(value);s.onchange=()=>onChange(s.value);return s;}
    /**
     * A Battler Motion sequence that plays one motion of the shared motion library and nothing else (`library:<id>`),
     * made the first time it is chosen for a battler's idle, reaction or other state and found again after: picked
     * straight from the motion library, without building a sequence first (owner, 2026-12-13).
     */
    /**
     * A sequence as every picker lists it: its number first, four digits, then its name, so the numbers stand in one
     * column however long the names are (owner, 2026-12-13: the name-then-number lists zigzagged).
     */
    sequenceName(id){const s=this.db.data.actionSequences?.[id];return `${String(id).padStart(4,'0')}: ${s?.name||''}`.trim();}
    /**
     * The battler's own 3D model's animations a reaction or idle can play: those set to play while standing (Idle)
     * and those played by name (action). Read from its model.json; [] for a sprite battler or anything else.
     * (Owner, 2026-12-13: Elija's Idle was not among the choices, while another battler's "Fleagus — Idle" was.)
     */
    modelAnimations(kind,record){
        try{
            if(!['actors','enemies'].includes(kind)||typeof RRDatabase3DBindings==='undefined')return null;
            const project=this.project();if(!project?.path)return null;
            const binding=RRDatabase3DBindings.get(project.path,kind,record.id,kind==='actors'?'battler':undefined);
            const graphic=ReactorBattleData.graphic(this.settings(),kind,record.id,record,binding),name=graphic?.type==='model'&&graphic.model?.name;
            if(!name)return null;
            const fs=require('fs'),path=require('path'),file=path.join(project.path,'3d',...String(name).split('/'),'model.json');
            const animations=JSON.parse(fs.readFileSync(file,'utf8')).animations||[];
            const seen=new Set(),list=[];
            for(const a of animations){const n=String(a?.name||'').trim();if(!n||seen.has(n.toLowerCase())||!['idle','action'].includes(a.trigger))continue;seen.add(n.toLowerCase());list.push({name:n,idle:a.trigger==='idle'});}
            return {model:String(name).split('/').pop(),animations:list};
        }catch(error){return null;}
    }
    /** The motion sequence that plays one of a model's own animations, made the first time it is chosen and found again after. */
    modelSequence(model,animation){
        const B=ReactorBattleData,records=this.db.data.actionSequences||=[null],motion=animation.idle?'idle':animation.name,name=`${model} — ${animation.name}`;
        const found=records.find(s=>s&&B.purpose(s)==='motion'&&s.name===name&&s.steps?.length===1&&s.steps[0].type==='motion'&&s.steps[0].motion===motion);
        if(found)return found.id;
        const id=records.length;records.push({id,version:1,purpose:'motion',name,steps:[B.step('motion',{motion,duration:60})]});
        return id;
    }
    librarySequence(value){
        const B=ReactorBattleData,records=this.db.data.actionSequences||=[null];
        const found=records.find(s=>s&&B.purpose(s)==='motion'&&s.steps?.length===1&&s.steps[0].type==='motion'&&s.steps[0].motion===value&&!(s.steps[0].parts||[]).length);
        if(found)return found.id;
        const id=records.length;records.push({id,version:1,purpose:'motion',name:B.libraryMotionLabel(value),steps:[B.step('motion',{motion:value,duration:60})]});
        return id;
    }
    field(host,label,input) {const row=this.element('label','rr-battle-field');row.append(this.element('span','',label),input);host.append(row);return input;}
    number(host,label,value,change,step=.1) {const input=this.element('input','database-field-value');input.type='number';input.step=step;input.value=value;input.onchange=()=>{if(Number.isFinite(input.valueAsNumber))change(input.valueAsNumber);};return this.field(host,label,input);}
    button(label,fn,raw=false) {const b=this.element('button','rr-btn-secondary',label,raw);b.type='button';b.onclick=fn;return b;}
    section(title) {const panel=this.element('div','database-section');panel.append(this.element('div','database-section-header',title));const body=this.element('div','database-section-content');panel.append(body);return {panel,body};}
    preserveDisclosures(host) {
        const keys=()=>{const counts=new Map();return [...host.querySelectorAll('details')].map(details=>{const title=details.querySelector('summary')?.getAttribute('data-i18n-text-source')||'',index=counts.get(title)||0;counts.set(title,index+1);return [title+':'+index,details];});};
        const states=new Map(keys().map(([key,details])=>[key,details.open]));
        return ()=>{for(const [key,details] of keys())if(states.has(key))details.open=states.get(key);};
    }
    /**
     * Action sequence assignments. Every record shows the same six phases, as
     * in Victor's Battle Motions: an assignment on a skill or item overrides
     * the weapon's, which overrides the class's, which overrides the actor's
     * or enemy's; a phase left inheriting keeps looking down that chain and
     * ends at the built-in behavior. An actor's own Execute is its unarmed
     * attack by default, so the old separate unarmed override folds into it.
     */
    assignment(container,kind,record) {
        if(!['skills','items','weapons','actors','enemies','classes'].includes(kind))return;
        const B=ReactorBattleData,settings=this.settings();
        const panel=this.element('details','database-section rr-battle-assignment-card');panel.dataset.sequenceAssignment=kind;
        const summary=this.element('summary','database-section-header');const title=this.element('span','','Action Sequences');const status=this.element('span','rr-battle-assignment-status');status.setAttribute('data-rr-i18n-skip','1');summary.append(title,status);panel.append(summary);
        const body=this.element('div','database-section-content');panel.append(body);
        const value=()=>settings[kind]?.[record.id]||{mode:'inherit'};
        const assignedCount=()=>{const v=value();if(v.mode==='sequence'||v.mode==='existing')return 1;return Object.values(v.phases||{}).filter(p=>p?.mode&&p.mode!=='inherit').length+Object.values(v.states||{}).filter(p=>p?.mode&&p.mode!=='inherit').length;};
        // A sequence is named as the Action Sequences list names it: its name, then its number.
        const sequenceLabel=id=>this.sequenceName(id);
        const describe=()=>{const v=value(),count=assignedCount();status.textContent=v.mode==='sequence'?this.text(this.message('Sequence: {name}',{name:sequenceLabel(v.sequenceId)})):v.mode==='existing'?this.text('Engine / plugin action'):count?this.text(this.message('{n} assigned',{n:count})):this.text('Using defaults');};
        panel.open=assignedCount()>0;panel.ontoggle=()=>{this.assignmentOpen=panel.open;};if(this.assignmentOpen!==undefined)panel.open=this.assignmentOpen;
        const set=binding=>{settings[kind]||={};settings[kind][record.id]=binding;this.changed();};
        const openSequence=id=>{const sequence=this.db.data.actionSequences?.[id];if(sequence){this.parent.openDatabase('actionSequences');this.parent.showDatabaseDetail(sequence,'actionSequences');this.parent._activeDatabaseList?.reveal?.(id);}};
        const level=kind==='items'?'skills':kind==='enemies'?'actors':kind;
        const isAttack=['weapons','actors','enemies'].includes(kind);
        // Fold a legacy unarmed override into the actor's own phases.
        if(kind==='actors'&&value().unarmed){
            const {unarmed,...rest}=value();
            const main=rest.mode&&rest.mode!=='inherit';
            set(main||!unarmed.mode||unarmed.mode==='inherit'?rest:{...rest,mode:unarmed.mode,...(unarmed.sequenceId!==undefined?{sequenceId:unarmed.sequenceId}:{}),...(unarmed.phases?{phases:unarmed.phases}:{})});
        }
        const draw=()=>{
            const restore=this.preserveDisclosures(body);body.replaceChildren();describe();
            const current=value();
            // Priority line with this record's level highlighted.
            const chain=this.element('div','rr-battle-priority');
            B.priorityChain.forEach(([id,label],index)=>{
                if(index)chain.append(this.element('span','rr-battle-priority-arrow','›',true));
                const step=this.element('span','rr-battle-priority-step'+(id===level?' is-current':''),label);chain.append(step);
            });
            body.append(chain);
            body.append(this.element('p','rr-battle-help',
                kind==='skills'||kind==='items'?'The sequence chosen here plays whenever this action is used, ahead of the weapon, class and battler.':
                kind==='weapons'?'The sequence chosen here plays for normal attacks with this weapon, unless the attack skill has its own.':
                kind==='classes'?'The sequence chosen here is the default for the class’s actors when the action and weapon have none.':
                'The sequence chosen here is this battler’s default; a weapon, skill or item with its own takes over the phases it provides.'));
            // One choice: a sequence provides the phases it marks; the rest inherit down the chain.
            const row=this.element('div','rr-battle-phase-row rr-battle-whole-row');body.append(row);
            const caption=this.element('div','rr-battle-phase-caption');caption.append(this.element('strong','','Action Sequence'));row.append(caption);
            const sequences=(this.db.data.actionSequences||[]).filter(s=>s&&B.purpose(s)==='action');
            // "None" says where the action comes from instead, level by level down the chain.
            const noneLabel=kind==='skills'||kind==='items'?'None (the weapon, class or battler’s)':kind==='weapons'?'None (the class or battler’s)':kind==='classes'?'None (the battler’s own)':'None (the built-in action)';
            // The older per-phase picks stay on the record when another choice is made (the game ignores them
            // then): the choice stays listed while any are kept, so they can be seen and chosen again.
            const keptPhases=Object.values(current.phases||{}).some(p=>p?.mode&&p.mode!=='inherit');
            const options=[['inherit',noneLabel],['existing','Use Engine / Plugin Action'],...(current.mode==='phases'||keptPhases?[['phases','Per-phase assignments (older)']]:[]),...sequences.map(s=>['sequence:'+s.id,sequenceLabel(s.id),true])];
            if(current.mode==='sequence'&&!this.db.data.actionSequences?.[current.sequenceId])options.push(['sequence:'+current.sequenceId,this.message('Missing Sequence #{id}',{id:current.sequenceId})]);
            const controls=this.element('div','rr-battle-assignment-controls');row.append(controls);
            const pick=this.select(options,current.mode==='sequence'?'sequence:'+current.sequenceId:current.mode==='existing'?'existing':current.mode==='phases'?'phases':'inherit',id=>{
                const {sequenceId,...rest}=current;
                if(id.startsWith('sequence:'))set({...rest,mode:'sequence',sequenceId:Number(id.slice(9))});
                else if(id==='existing')set({...rest,mode:'existing'});
                else if(id==='phases')set(normalize({...rest,mode:'phases'}));
                else set({...rest,mode:'inherit'});
                draw();
            });pick.setAttribute('aria-label',this.text('Action Sequence'));controls.append(pick);
            if(current.mode==='sequence')controls.append(this.button('Open Sequence',()=>openSequence(current.sequenceId)));
            else controls.append(this.button('New Sequence',()=>{
                const records=this.db.data.actionSequences||=[null],id=records.length,steps=B.phaseIds().flatMap(phase=>B.defaultPhase(phase,{isAttack}).steps.map(step=>({...step,phase})));
                records.push({id,version:1,name:(record.name||'#'+record.id)+' — '+this.text('Action'),phases:B.phaseIds(),steps});
                set({...value(),mode:'sequence',sequenceId:id});openSequence(id);
            }));
            if(current.mode==='sequence'){
                const sequence=this.db.data.actionSequences?.[current.sequenceId],provided=sequence?B.sequencePhases(sequence):[],inherited=B.phaseIds().filter(p=>!provided.includes(p)),name=p=>this.text(B.actionPhases.find(([id])=>id===p)[1]);
                body.append(this.element('p','rr-battle-help',sequence?(inherited.length?this.message('Provides {provided}. {inherited} come from the next level down.',{provided:provided.map(name).join(', '),inherited:inherited.map(name).join(', ')}):'Provides every phase: this sequence is the whole action.'):'This sequence is missing.'));
            }else body.append(this.element('p','rr-battle-help',current.mode==='existing'?'Stops the lookup here and uses the engine or enabled battle plugin for the whole action.':current.mode==='phases'?'Each phase below is picked on its own from sequences made for that phase alone. Newer sequences mark their own phases; choose one above to switch.':
                kind==='actors'||kind==='enemies'?'No sequence of its own: the built-in action plays, unless a skill, item or weapon brings one.':kind==='classes'?'No sequence of its own: the battler’s own plays, else the built-in action.':'No sequence of its own: the next level down decides (class, then battler), else the built-in action.'));
            if(current.mode==='phases'){
            const list=this.element('div','rr-battle-phase-list');body.append(list);
            for(const [phase,label,help] of B.actionPhases){
                const binding=current.phases?.[phase]||{mode:'inherit'},line=this.element('div','rr-battle-phase-row');list.append(line);
                const cap=this.element('div','rr-battle-phase-caption');cap.append(this.element('span','rr-battle-phase-number',String(B.actionPhases.findIndex(p=>p[0]===phase)+1),true),this.element('strong','',label));line.append(cap);
                cap.title=this.text(help);line.classList.add('rr-battle-phase-compact');
                const choices=[['inherit','Inherit'],['existing','Built-in'],...(this.db.data.actionSequences||[]).filter(s=>s&&B.purpose(s)===phase).map(s=>['sequence:'+s.id,this.sequenceName(s.id),true])];
                if(binding.mode==='sequence'&&!choices.some(o=>o[0]==='sequence:'+binding.sequenceId))choices.push(['sequence:'+binding.sequenceId,this.message('Missing or Incompatible Sequence #{id}',{id:binding.sequenceId})]);
                const row=this.element('div','rr-battle-assignment-controls');line.append(row);
                row.append(this.select(choices,binding.mode==='sequence'?'sequence:'+binding.sequenceId:binding.mode,id=>{
                    const next=id.startsWith('sequence:')?{mode:'sequence',sequenceId:Number(id.slice(9))}:{mode:id};
                    set(normalize({...value(),mode:'phases',phases:{...value().phases,[phase]:next}}));draw();
                }));
                row.querySelector('select').setAttribute('aria-label',this.text(label));
                if(binding.mode==='sequence')row.append(this.button('Open Sequence',()=>openSequence(binding.sequenceId)));
            }
            }
            if(['actors','enemies','classes','skills','items'].includes(kind)){
                const ownModel=this.modelAnimations(kind,record);
                const details=this.element('details','rr-battle-motion-details');details.append(this.element('summary','','Reactions and Idle Motions'));body.append(details);
                details.append(this.element('p','rr-battle-help','Separate from the action phases above: how the battler stands, gets hit, evades, or falls. These never apply damage.'));
                for(const [state,label] of B.battlerStates.filter(([state])=>!['abnormal','sleep'].includes(state)&&(!['skills','items'].includes(kind)||['damage','evade','magicEvade','collapse'].includes(state)))){
                    // The battler's own model's animations, the motion sequences (shared by every battler), then the whole
                    // motion library: an animation or a library motion chosen becomes a sequence of its own (modelSequence,
                    // librarySequence).
                    const binding=value().states?.[state]||{mode:'inherit'},options=[['inherit','Follow Battler Defaults'],['existing','Use Built-in Motion'],
                        ...(ownModel?.animations.length?[{group:this.message('3D Model: {name}',{name:ownModel.model}),options:ownModel.animations.map(a=>['model:'+a.name,a.name,true])}]:[]),
                        {group:'Motion Sequences (any battler)',options:(this.db.data.actionSequences||[]).filter(s=>s&&B.purpose(s)==='motion').map(s=>['sequence:'+s.id,this.sequenceName(s.id),true])},
                        ...(B.libraryMotionGroups?.()||[]).map(g=>({group:this.message('Motion Library: {group}',{group:this.text(g.label)}),options:g.motions.map(m=>[m.value,m.label,true])}))];
                    const row=this.element('div','rr-battle-phase-row');details.append(row);row.append(this.element('strong','',label));const controls=this.element('div','rr-battle-assignment-controls');row.append(controls);controls.append(this.select(options,binding.mode==='sequence'?'sequence:'+binding.sequenceId:binding.mode,id=>{
                        if(id.startsWith(B.LIBRARY_MOTION))id='sequence:'+this.librarySequence(id);
                        if(id.startsWith('model:')){const animation=ownModel?.animations.find(a=>a.name===id.slice(6));if(!animation)return;id='sequence:'+this.modelSequence(ownModel.model,animation);}
                        set({...value(),states:{...value().states,[state]:id.startsWith('sequence:')?{mode:'sequence',sequenceId:Number(id.slice(9))}:{mode:id}}});draw();
                    }));
                    controls.querySelector('select').setAttribute('aria-label',this.text(label));
                    controls.append(this.button(binding.mode==='sequence'?'Open Sequence':'Create Motion',()=>{
                        let id=binding.sequenceId;
                        if(binding.mode!=='sequence'){const records=this.db.data.actionSequences||=[null];id=records.length;records.push({id,version:1,purpose:'motion',name:(record.name||'#'+record.id)+' — '+this.text(label),steps:[B.step('motion',{motion:state,duration:60})]});set({...value(),states:{...value().states,[state]:{mode:'sequence',sequenceId:id}}});}
                        const sequence=this.db.data.actionSequences[id];if(sequence){this.parent.openDatabase('actionSequences');this.parent.showDatabaseDetail(sequence,'actionSequences');}
                    }));
                }
            }
            restore();
        };
        // A phases binding with nothing assigned is the same as inheriting;
        // store it that way so a complete sequence lower in the chain still wins.
        const normalize=binding=>{
            const assigned=Object.values(binding.phases||{}).some(p=>p?.mode&&p.mode!=='inherit');
            const {sequenceId,...rest}=binding;
            return assigned?{...rest,mode:'phases'}:{...rest,mode:'inherit'};
        };
        draw();
        const layout=container.firstElementChild||container;
        if(layout!==container){layout.style.height='auto';layout.style.minHeight='100%';}
        panel.style.flexShrink='0';layout.append(panel);
    }
    /**
     * One battler control per record. The graphic type lives in the same box
     * (actors: the Images card's battler slot; enemies: the General card's
     * battler rows) as the file, preview and change button, and the sprite
     * options fold out beneath it. The default 2D type and the 3D type write
     * the record's own battler name and 3D binding; the other types are
     * stored in the battle presentation settings.
     */
    battlerGraphic(container,kind,record) {
        if(!['actors','enemies'].includes(kind))return;
        const B=ReactorBattleData,settings=this.settings(),project=this.parent.currentProject;
        if(!project?.path||typeof RRDatabase3DBindings==='undefined')return;
        const get=()=>settings[kind]?.[record.id]?.graphic||{mode:'auto'};
        const set=value=>{settings[kind]||={};settings[kind][record.id]={...settings[kind][record.id],graphic:value};this.changed();};
        const slot=kind==='actors'?'battler':undefined;
        const binding=()=>{try{return RRDatabase3DBindings.get(project.path,kind,record.id,slot);}catch(error){return null;}};
        const defaultMode=kind==='actors'?'sv':'static';
        const modes=[...B.graphicModes.filter(([m])=>m===defaultMode),...B.graphicModes.filter(([m])=>m!=='auto'&&m!==defaultMode)];

        // Hosts: the existing box or rows, plus where the options fold lives.
        let api,host,optionsHost,explicitPane,previewCanvas,nameTag,button,legacyButtonClick,restoreLegacy;
        if(kind==='actors'){
            const box=container.querySelectorAll('.database-actor-images .graphic-preview-box')[2];
            api=box?._rr3dSlot;if(!box||!api)return;
            host=box;optionsHost=box.closest('.database-section-content')||box.parentElement;
            button=api.button;legacyButtonClick=button.onclick;
            api.corner.style.display='none';
            explicitPane=this.element('div','rr-battler-explicit-pane');explicitPane.style.cssText='display:none;flex-direction:column;align-items:center;justify-content:center;height:176px;box-sizing:border-box;';
            previewCanvas=this.element('canvas','rr-battler-graphic-preview');previewCanvas.width=144;previewCanvas.height=144;previewCanvas.style.cssText='width:144px;height:144px;';
            nameTag=api.nameTag2d||this.element('div','rr-battler-graphic-name');
            explicitPane.append(previewCanvas);api.pane.parentNode.insertBefore(explicitPane,api.pane.nextSibling);
            restoreLegacy=()=>{box.dataset.rrExplicit='false';button.onclick=legacyButtonClick;explicitPane.style.display='none';api.sync();};
        }else{
            const preview=container.querySelector('#enemy-battler-preview-'+record.id);
            const general=preview?.closest('.database-section-content');
            const row=general?.querySelector('.rr-3d-binding-row');
            api=row?._rr3d;if(!preview||!api)return;
            host=general;optionsHost=general;
            api.checkLabel.style.display='none';
            button=general.querySelector('#enemy-change-battler-'+record.id);
            explicitPane=preview;
            restoreLegacy=()=>{
                host.dataset.rrExplicit='false';
                const value=general.querySelector('.enemy-image-controls .database-field-value');if(value)value.textContent=record.battlerName||this.text('(None)');
                if(button)this.setText(button,'Change...');
                api.sync();this.parent.enemyEditor?.loadBattlerPreview?.(record);
            };
        }

        let generation=0;
        const enemyRows=()=>kind==='enemies'?[...host.querySelectorAll('.enemy-image-controls')]:[];
        const optionsCard=this.element('details','rr-battle-motion-details rr-battler-graphic-card');optionsCard.append(this.element('summary','','Battler Options'));
        const optionsBody=this.element('div','rr-battler-graphic-options-body');optionsCard.append(optionsBody);optionsCard.style.display='none';
        if(kind==='actors')optionsHost.append(optionsCard);else host.insertBefore(optionsCard,(enemyRows()[1]||explicitPane).nextSibling);

        const typeSelect=this.select(modes,defaultMode,mode=>choose(mode));
        typeSelect.setAttribute('aria-label',this.text('Graphic Type'));typeSelect.classList.add('rr-battler-type');
        if(kind==='actors'){typeSelect.style.cssText='width:100%;margin:4px 0 0;';const bottomRow=button.parentNode;bottomRow.parentNode.insertBefore(typeSelect,bottomRow.nextSibling);}
        else{const line=this.element('label','rr-battle-field rr-battler-type-row');line.append(this.element('span','','Graphic Type'),typeSelect);const row=api.checkLabel.closest('.rr-3d-binding-row');row.parentNode.insertBefore(line,row);}

        const choose=mode=>{
            const g=get();
            if(mode==='model'){
                set({...g,mode:'auto'});
                if(binding()){draw();return;}
                api.openPicker();return;
            }
            if(mode===defaultMode){
                if(binding()&&!api.clear())return;
                set({...g,mode:'auto'});draw();return;
            }
            set({...g,mode});draw();
        };
        const pickImage=(resolved,commit)=>{
            const path=require('path'),folder=path.join(project.path,'img',resolved.folder),files=RRAssetFiles.listNames(folder,['.png']);
            this.parent.showImagePicker(this.text('Choose Battler Graphic'),files,(name,index)=>commit({name,index:index||0}),file=>RRAssetFiles.urlFor(folder,file,['.png']),resolved.name,
                {allowNone:true,...(resolved.type==='character'?{sheetType:'character',currentIndex:get().index||0}:{})});
        };
        const explicitChange=()=>{
            const token=generation,g=get(),resolved=B.graphic(settings,kind,record.id,record,binding());
            const commit=change=>{if(!host.isConnected||token!==generation)return;set({...get(),...change});draw();};
            if(resolved.type==='model')new ModelGraphicPicker({getCurrentProject:()=>project,mapEditor3D:window.reactor?.mapEditor3D}).show(resolved.model,result=>commit({model:result}));
            else pickImage(resolved,commit);
        };
        if(kind==='enemies'&&button)button.addEventListener('click',event=>{if(host.dataset.rrExplicit!=='true')return;event.stopImmediatePropagation();event.preventDefault();explicitChange();},true);

        const drawPreview=(resolved,token)=>{
            if(kind==='enemies'){
                explicitPane._battlerPreviewRequest={};explicitPane.dataset.model='';explicitPane.style.filter='';
                previewCanvas=this.element('canvas','rr-battler-graphic-preview');previewCanvas.width=240;previewCanvas.height=180;explicitPane.replaceChildren(previewCanvas);
            }else{
                previewCanvas.getContext('2d').clearRect(0,0,previewCanvas.width,previewCanvas.height);
                nameTag.textContent=resolved.type==='model'?resolved.model?.name||this.text('No Model Selected'):resolved.name||this.text('No Image Selected');nameTag.title=nameTag.textContent;
            }
            const W=previewCanvas.width,H=previewCanvas.height;
            if(resolved.type==='model'&&resolved.model){
                Promise.resolve(RRDatabase3DBindings.modelThumbnail(this.parent.reactor3dEditor,resolved.model)).then(url=>{if(token!==generation||!previewCanvas.isConnected||!url)return;const image=new Image();image.onload=()=>{if(token!==generation)return;const scale=Math.min(W/image.width,H/image.height);previewCanvas.getContext('2d').drawImage(image,(W-image.width*scale)/2,(H-image.height*scale)/2,image.width*scale,image.height*scale);};image.src=url;}).catch(console.warn);
            }else if(resolved.name){
                const image=new Image();image.onload=()=>{if(token!==generation||!previewCanvas.isConnected)return;const f=B.graphicFrame(resolved,image.width,image.height,'idle',0,kind==='actors'?-90:90),c=previewCanvas.getContext('2d'),scale=Math.min((W-20)/f.width,(H-20)/f.height);c.imageSmoothingEnabled=false;c.save();c.translate(W/2,H/2-(kind==='actors'?resolved.offsetY||0:0));c.scale(resolved.mirror?-1:1,1);c.drawImage(image,f.x,f.y,f.width,f.height,-f.width*scale/2,-f.height*scale/2,f.width*scale,f.height*scale);c.restore();};
                image.src=RRAssetFiles.urlFor(require('path').join(project.path,'img',resolved.folder),resolved.name,['.png']);
            }
        };

        const drawOptions=(g,resolved)=>{
            const restore=this.preserveDisclosures(optionsCard);optionsBody.replaceChildren();
            const basic=this.element('div','rr-battle-graphic-options');optionsBody.append(basic);
            const options=this.element('details','rr-battle-motion-details');options.append(this.element('summary','','Advanced'));optionsBody.append(options);
            const dimensions=this.element('div','rr-battle-graphic-options');options.append(dimensions);
            this.number(basic,'Scale',g.scale||1,value=>{set({...get(),scale:Math.max(.1,Math.min(10,value))});draw();},.1);
            this.number(dimensions,'Vertical Offset (pixels)',g.offsetY||0,value=>{set({...get(),offsetY:value});draw();},1);
            // The game moves only an actor's picture on the flat battle screen (P.updateGraphicBitmap): the field says where it does nothing.
            dimensions.append(this.element('p','rr-battle-help',kind==='enemies'?'Vertical Offset is not used for enemies: the game does not move an enemy by it.':'Vertical Offset is not used in a Battle Room.'));
            const mirror=this.element('input');mirror.type='checkbox';mirror.checked=!!g.mirror;mirror.onchange=()=>{set({...get(),mirror:mirror.checked});draw();};this.field(basic,'Mirror',mirror);
            // Sheet battlers only: whether the stock weapon swing draws with attack motions. Weapons in hand are the sequences' business.
            for(const [key,label,def] of [['showWeapon','Show Weapon Motion',true]]){const box=this.element('input');box.type='checkbox';box.checked=g[key]??def;box.onchange=()=>set({...get(),[key]:box.checked});this.field(dimensions,label,box);}
            if(kind==='enemies'){
                this.field(dimensions,'Attack Animation',this.select([[0,'Use Weapon Animation'],...(this.db.data.animations||[]).filter(Boolean).map(a=>[a.id,a.name,true])],g.attackAnimationId||0,v=>set({...get(),attackAnimationId:Number(v)})));
                for(let slot=0;slot<2;slot++)this.field(dimensions,this.message('Weapon {n}',{n:slot+1}),this.select([[0,'None'],...(this.db.data.weapons||[]).filter(Boolean).map(w=>[w.id,w.name,true])],g.weaponIds?.[slot]||0,v=>{const ids=[...(get().weaponIds||[0,0])];ids[slot]=Number(v);set({...get(),weaponIds:ids});}));
            }
            if(resolved.type==='character'){
                this.field(basic,'Facing',this.select([['auto','Face the Target'],[2,'Down'],[4,'Left'],[6,'Right'],[8,'Up']],g.direction||'auto',v=>{set({...get(),direction:v==='auto'?undefined:Number(v)});draw();}));
                const name=this.element('input','database-field-value');name.value=g.damagedName||'';name.onchange=()=>set({...get(),damagedName:name.value});this.field(options,'Defeated Character File',name);
                this.number(dimensions,'Defeated Character Index (1–8)',(g.damagedIndex||0)+1,v=>set({...get(),damagedIndex:Math.max(0,Math.min(7,Math.round(v)-1))}),1);
                this.field(dimensions,'Defeated Direction',this.select([[2,'Down'],[4,'Left'],[6,'Right'],[8,'Up']],g.damagedDirection||2,v=>set({...get(),damagedDirection:Number(v)})));
            }
            if(['sv','character'].includes(resolved.type)){
                this.number(dimensions,'Frames per Motion',g.frames||3,value=>{set({...get(),frames:Math.max(1,Math.min(60,Math.round(value)))});draw();},1);
                this.number(dimensions,'Frames per Step',g.speed||12,value=>set({...get(),speed:Math.max(1,Math.round(value))}),1);
                if(resolved.type==='sv'){
                    this.number(dimensions,'Motion Columns',g.motionColumns||3,value=>{set({...get(),motionColumns:Math.max(1,Math.min(32,Math.round(value)))});draw();},1);
                    this.number(dimensions,'Motion Rows',g.motionRows||6,value=>{set({...get(),motionRows:Math.max(1,Math.min(32,Math.round(value)))});draw();},1);
                }
                const details=this.element('details','rr-battle-motion-details');details.append(this.element('summary','','Sprite Motion Mapping'));optionsBody.append(details);
                for(const [motion,label] of [...B.battlerStates,['walk','Walk'],['run','Run'],['punch','Punch'],['cast','Cast'],['return','Return'],['attack','Attack'],['thrust','Thrust'],['swing','Swing'],['missile','Missile'],['skill','Skill'],['item','Item']]){
                    const m=g.motions?.[motion]||{},row=this.element('div','rr-battle-sprite-motion');details.append(row);row.append(this.element('strong','',label));
                    const update=patch=>set({...get(),motions:{...get().motions,[motion]:{...get().motions?.[motion],...patch}}});
                    if(resolved.type==='sv')this.number(row,'Motion Index',(m.index??B.spriteMotions[motion]??1)+1,v=>update({index:Math.max(0,Math.round(v)-1)}),1);
                    else this.field(row,'Direction',this.select([[0,'Auto'],[2,'Down'],[4,'Left'],[6,'Right'],[8,'Up']],m.direction||0,v=>update({direction:Number(v)||undefined})));
                    this.number(row,'Frames',m.frames||g.frames||3,v=>update({frames:Math.max(1,Math.min(g.frames||3,Math.round(v)))}),1);
                    this.number(row,'Speed',m.speed||g.speed||12,v=>update({speed:Math.max(1,Math.round(v))}),1);
                    this.field(row,'Playback',this.select([['default','Default'],['loop','Loop'],['once','Hold Last Frame'],['play','Play Once']],m.loop===undefined?'default':m.loop===true?'loop':m.loop==='once'?'once':'play',v=>update({loop:v==='default'?undefined:v==='loop'?true:v==='once'?'once':false})));
                }
            }
            restore();
        };

        const draw=()=>{
            if(!host.isConnected)return;
            const token=++generation,g=get(),spec=binding(),explicit=!!g.mode&&g.mode!=='auto';
            const resolved=B.graphic(settings,kind,record.id,record,spec);
            typeSelect.value=explicit?g.mode:spec?'model':defaultMode;
            const wasExplicit=host.dataset.rrExplicit==='true';
            if(!explicit){
                optionsCard.style.display='none';
                if(wasExplicit)restoreLegacy();
                if(kind==='enemies'){for(const controls of enemyRows())controls.style.display=spec?'none':'';}
                return;
            }
            host.dataset.rrExplicit='true';
            if(kind==='actors'){
                api.canvasBox.style.display='none';api.pane.style.display='none';explicitPane.style.display='flex';
                if(api.nameTag2d)api.nameTag2d.style.display='';
                this.setText(api.label,'Battler');
                this.setText(button,resolved.type==='model'?'Change Model':'Change Image');
                button.onclick=explicitChange;
            }else{
                api.name.style.display='none';api.change.style.display='none';
                const [imageRow,hueRow]=enemyRows();
                if(imageRow){imageRow.style.display='';for(const input of imageRow.querySelectorAll('input,button'))input.disabled=false;const value=imageRow.querySelector('.database-field-value');if(value)value.textContent=resolved.type==='model'?resolved.model?.name||this.text('(None)'):resolved.name||this.text('(None)');}
                if(hueRow)hueRow.style.display='none';
                if(button)this.setText(button,resolved.type==='model'?'Change Model':'Change...');
            }
            drawPreview(resolved,token);
            optionsCard.style.display=resolved.type==='model'?'none':'';
            if(resolved.type!=='model')drawOptions(g,resolved);
        };
        api.afterSync=()=>draw();
        draw();
    }
    /**
     * A state's motion, set in one place: one list holds the four side-view motions (the state's own `motion`),
     * the other motions a drawn battler can play (`graphicMotion.motion`) and the motion sequences (`reaction`).
     * Choosing one clears the other two, so what the list shows is what the battler does.
     */
    stateGraphic(container,record){
        const settings=this.settings(),{panel,body}=this.section('Motion');body.classList.add('rr-state-motion-fields');
        panel.querySelector('.database-section-header')?.setAttribute('data-section-key','motion');
        const get=()=>settings.states?.[record.id]?.graphicMotion||{};
        const set=patch=>{settings.states||={};settings.states[record.id]={...settings.states[record.id],graphicMotion:{...get(),...patch}};this.changed();};
        const B=ReactorBattleData,reaction=()=>settings.states?.[record.id]?.reaction||{mode:'inherit'};
        const setReaction=binding=>{settings.states||={};settings.states[record.id]={...settings.states[record.id],reaction:binding};this.changed();};
        const live=()=>this.db.data.states?.[record.id]||record;
        const setStock=index=>{const state=live();if((state.motion||0)!==index){state.motion=index;if(state!==record)record.motion=index;this.db.updateState?.(record.id,state);}};
        const STOCK=['Normal','Abnormal','Sleep','Dead'];
        const OTHER=['walk','chant','guard','damage','evade','attack','thrust','swing','missile','cast','skill','item','escape','dying','victory'];
        const label=name=>(B.battlerStates.find(([key])=>key===name)||[])[1]||name.charAt(0).toUpperCase()+name.slice(1);
        const chosen=()=>{
            const binding=reaction();
            if(binding.mode==='sequence')return 'sequence:'+binding.sequenceId;
            if(get().motion)return 'sprite:'+get().motion;
            return 'stock:'+Math.max(0,Math.min(3,Number(live().motion)||0));
        };
        const motionRow=this.element('div','rr-battle-assignment-controls');
        const drawMotion=()=>{
            motionRow.replaceChildren();const binding=reaction(),own=get().motion;
            const options=STOCK.map((name,index)=>['stock:'+index,name]).concat(OTHER.map(name=>['sprite:'+name,label(name)]));
            if(own&&!OTHER.includes(own))options.push(['sprite:'+own,own,true]);
            options.push(...(this.db.data.actionSequences||[]).filter(s=>s&&B.purpose(s)==='motion').map(s=>['sequence:'+s.id,this.sequenceName(s.id),true]));
            if(binding.mode==='sequence'&&!this.db.data.actionSequences?.[binding.sequenceId])options.push(['sequence:'+binding.sequenceId,this.message('Missing Sequence #{id}',{id:binding.sequenceId})]);
            const select=this.select(options,chosen(),value=>{
                const [kind,rest]=[value.slice(0,value.indexOf(':')),value.slice(value.indexOf(':')+1)];
                if(kind==='sequence'){setReaction({mode:'sequence',sequenceId:Number(rest)});if(get().motion)set({motion:''});}
                else{
                    if(reaction().mode==='sequence')setReaction({mode:'inherit'});
                    if(kind==='sprite')set({motion:rest});
                    else{if(get().motion)set({motion:''});setStock(Number(rest));this.changed();}
                }
                drawMotion();
            });
            select.classList.add('rr-state-motion-select');
            motionRow.append(select);
            motionRow.append(this.button(binding.mode==='sequence'?'Open Sequence':'Create Motion',()=>{
                let id=binding.sequenceId;
                if(binding.mode!=='sequence'){const records=this.db.data.actionSequences||=[null];id=records.length;records.push({id,version:1,purpose:'motion',name:(record.name||'#'+record.id)+' — '+this.text('Reaction'),steps:[B.step('motion',{motion:get().motion||(live().motion===2?'sleep':'abnormal'),duration:60})]});setReaction({mode:'sequence',sequenceId:id});if(get().motion)set({motion:''});}
                const sequence=this.db.data.actionSequences[id];if(sequence){this.parent.openDatabase('actionSequences');this.parent.showDatabaseDetail(sequence,'actionSequences');}
            }));
        };
        this.field(body,'Motion',motionRow);drawMotion();
        body.append(this.element('p','rr-battle-help','What the battler does while this state is on it; the highest-priority state wins. A sequence plays instead of the idle motion.'));
        this.number(body,'Idle Speed Multiplier',get().speedMultiplier||1,v=>set({speedMultiplier:Math.max(.1,v)}),.1);
        const details=this.element('details','rr-battle-motion-details');details.append(this.element('summary','','Advanced'));const advanced=this.element('div','rr-battle-graphic-options');details.append(advanced);body.append(details);
        this.number(advanced,'Motion Priority',get().priority??record.priority??50,v=>set({priority:Math.round(v)}),1);
        this.number(advanced,'Custom Motion Index (0 = named motion)',get().index===undefined?0:get().index+1,v=>set({index:v>0?Math.round(v)-1:undefined}),1);
        this.number(advanced,'Motion Frames (0 = graphic default)',get().frames||0,v=>set({frames:Math.max(0,Math.round(v))}),1);
        this.field(advanced,'Direction',this.select([[0,'Use Graphic Direction'],[2,'Down'],[4,'Left'],[6,'Right'],[8,'Up']],get().direction||0,v=>set({direction:Number(v)})));
        this.field(advanced,'Playback',this.select([['loop','Loop'],['once','Hold Last Frame'],['play','Play Once']],get().loop===false?'play':get().loop==='once'?'once':'loop',v=>set({loop:v==='loop'?true:v==='once'?'once':false})));
        this.number(advanced,'Motion Speed (0 = graphic default)',get().speed||0,v=>set({speed:Math.max(0,Math.round(v))}),1);
        (container.firstElementChild||container).append(panel);panel.style.marginTop='16px';
    }
    roomPanel(troopEditor) {
        const {panel,body}=this.section('Battle Scene'),id=troopEditor.currentTroopId;
        const settings=this.settings();let config=settings.troops[id]||{type:'battleback'};
        const details=this.element('div','rr-battle-room-settings');
        const type=this.select([['battleback','Battleback'],['room','Battle Room']],config.type||'battleback',value=>{
            config={...config,type:value};settings.troops[id]=config;this.changed();draw();troopEditor.loadAndRenderCanvas?.();
        });body.append(type,details);
        const draw=()=>{
            this.roomPanelRedraw=()=>{if(details.isConnected)draw();};
            details.replaceChildren();if(config.type!=='room')return;
            const maps=(this.parent.currentProject.maps||this.db.data.mapInfos||[]).filter(Boolean);
            details.append(this.select([['0','Choose Map…'],['-1','The map the battle starts on'],...maps.map(m=>[m.id,m.name,true])],config.mapId||0,async value=>{
                // The map the battle starts on (-1): the game stages it where it begins (ReactorBattlePresentation.resolveRoom);
                // the places it is fought keep their own layouts.
                if(Number(value)===-1){config={type:'room',mapId:-1,cameraSource:'custom',camera:{...(config.camera||{}),mode:config.camera?.mode||'cinematic'},actors:[],enemies:[],eventModes:{},places:config.places||{}};settings.troops[id]=config;this.changed();draw();troopEditor.loadAndRenderCanvas?.();return;}
                const project=this.parent.currentProject,map=await this.readMap(Number(value));if(!map||this.parent.currentProject!==project||!panel.isConnected)return;
                config=ReactorBattleData.room(map);settings.troops[id]=config;this.changed();draw();troopEditor.loadAndRenderCanvas?.();
            }));
            if(Number(config.mapId)===-1){this.herePanel(details,config,troopEditor);this.unitPanel(details,troopEditor);return;}
            const setup=this.button('Set Up Room',()=>this.roomDialog(config,troopEditor));setup.disabled=!(config.mapId>0);details.append(setup);
            if(config.mapId>0)this.unitPanel(details,troopEditor);
            if(config.mapId>0)this.readMap(config.mapId).then(map=>{if(!details.isConnected||config.type!=='room')return;for(const event of map.events.filter(Boolean)){
                this.field(details,this.message('Room Event: {name}',{name:event.name}),this.select([['called','Called Only'],['enter','On Room Enter'],['parallel','Parallel During Battle']],config.eventModes?.[event.id]||'called',mode=>{config.eventModes||={};config.eventModes[event.id]=mode;this.changed();}));
                details.append(this.button(this.message('Add Call to Troop Page: {name}',{name:event.name}),()=>{const page=troopEditor.currentTroop.pages[troopEditor.currentBattlePageIndex];if(!page)return;page.list.splice(Math.max(0,page.list.length-1),0,{code:357,indent:0,parameters:['RPGReactor','BattleRoomEvent','Call Battle Room Event',{eventId:String(event.id)}]});troopEditor.persistTroop();const list=document.getElementById('battle-command-list');if(list)troopEditor.renderCommandList(list,page);}));
            }}).catch(error=>details.append(this.element('p','rr-battle-help',error.message)));
            details.append(this.element('p','rr-battle-help','Troop events and the battle HUD remain part of this battle. Room positions are separate from battleback positions.'));
        };draw();return panel;
    }
    /**
     * A troop fought on the map the battle starts on: where it is fought (each Battle Processing for it in a map's
     * events; the maps whose encounters name it), and for each event a layout of its own on that map, set up as a
     * Battle Room is, kept in `config.places["map:event"]`; with none, the game lays it out round the player.
     */
    herePanel(details,config,troopEditor){
        this.roomPanelKept=key=>!!(details.isConnected&&details.querySelector(`[data-place="${key}"][data-kept="1"]`));
        const help=this.element('p','rr-battle-help','This battle is fought on the map, where it starts. Unless you set it up, the party stands where the player is and the enemies ahead. Click a place below to see it in the preview, then Set Up Battle to choose the camera and where everyone stands there.');
        const list=this.element('div','rr-battle-here-places');list.append(this.element('p','rr-battle-help','Looking for where this troop is fought…'));
        details.append(help,list);
        this.troopUses(troopEditor.currentTroopId).then(uses=>{
            if(!list.isConnected)return;list.replaceChildren();
            const first=uses.find(use=>use.eventId),keys=uses.filter(use=>use.eventId).map(use=>use.mapId+':'+use.eventId);
            const picked=keys.includes(this.herePreviewKey)?this.herePreviewKey:first?first.mapId+':'+first.eventId:null;
            if(!uses.length){list.append(this.element('p','rr-battle-help','No map event or encounter list fights this troop yet.'));return;}
            for(const use of uses){
                const row=this.element('div','rr-battle-here-place'),label=this.element('span','rr-battle-here-name',use.label);row.append(label);
                if(use.eventId){row.dataset.place=use.mapId+':'+use.eventId;row.dataset.kept=config.places?.[row.dataset.place]?'1':'0';}
                if(use.eventId){
                    const key=use.mapId+':'+use.eventId,kept=config.places&&config.places[key];
                    // A row is a tab: the one picked is the one the preview shows (the first, else).
                    row.tabIndex=0;row.setAttribute('role','tab');row.classList.toggle('is-picked',key===picked);
                    const pick=()=>{this.herePreviewKey=key;for(const other of list.children)other.classList.toggle('is-picked',other===row);troopEditor.loadAndRenderCanvas?.();};
                    row.onclick=e=>{if(!e.target.closest('button'))pick();};row.onkeydown=e=>{if((e.key==='Enter'||e.key===' ')&&e.target===row){e.preventDefault();pick();}};
                    // Automatic: the game places everyone round the player; Custom: the camera and places set up here.
                    row.append(this.element('span','rr-battle-here-state',kept?'Custom':'Automatic'));
                    const setUp=this.button('Set Up Battle',()=>this.setUpPlace(config,troopEditor,use,key));setUp.title=this.text('Choose the camera and where everyone stands when this battle starts here.');row.append(setUp);
                    if(kept){const reset=this.button('Reset to Automatic',()=>{delete config.places[key];this.changed();this.roomPanelRedraw?.();troopEditor.loadAndRenderCanvas?.();});reset.title=this.text('Forget this setup: the party stands where the player is and the enemies ahead.');row.append(reset);}
                }else row.append(this.element('span','rr-battle-here-state','Automatic'));
                list.append(row);
            }
        }).catch(error=>{list.replaceChildren(this.element('p','rr-battle-help',error.message));});
    }
    /**
     * Position: where one unit of the preview stands, exactly: pick a party slot or an enemy, type X, Y, Z and Facing.
     * Filled by the preview once it is drawn (`previewApi`); on the map the battle starts on, **Stand on Ground** puts it
     * back on the ground under it.
     */
    unitPanel(details,troopEditor){
        const host=this.element('div','rr-battle-unit-fields');details.append(host);
        this.drawUnitFields=()=>{
            if(!host.isConnected){if(this.drawUnitFields===draw)this.drawUnitFields=null;return;}
            host.replaceChildren(this.element('h4','','Position'));const api=this.previewApi;
            if(!api){host.append(this.element('p','rr-battle-help','Shown once the preview is drawn.'));return;}
            const {side,index}=api.selection(),p=api.position(side,index),members=troopEditor.currentTroop.members;
            const units=[...Array(api.counts.actors)].map((_,i)=>['actors:'+i,this.message('Party Slot {n}',{n:i+1})]).concat([...Array(api.counts.enemies)].map((_,i)=>['enemies:'+i,this.message('Enemy {n}: {name}',{n:i+1,name:this.db.data.enemies?.[members[i]?.enemyId]?.name||''})]));
            this.field(host,'Unit¦battle',this.select(units,side+':'+index,value=>{const [s,i]=value.split(':');api.select(s,Number(i));}));
            const grid=this.element('div','rr-battle-unit-grid');host.append(grid);
            for(const key of ['x','y','z','facing'])this.number(grid,key==='facing'?'Facing':key.toUpperCase(),Math.round((p[key]||0)*100)/100,value=>api.set(side,index,{[key]:value}),key==='facing'?15:.1);
            if(api.ground){const g=api.ground(p.x,p.y);const b=this.button('Stand on Ground',()=>api.set(side,index,{z:g}));b.disabled=g===null||Math.abs((p.z||0)-g)<.001;host.append(b);}
            host.append(this.element('p','rr-battle-help','Drag a marker in the preview (P: party, E: enemy), or draw a box round several to move them together; Shift-click adds or removes one. Arrow keys move the picked ones, Q and E turn them; Shift for bigger steps.'));
        };
        const draw=this.drawUnitFields;draw();
    }
    /** Every place a troop is fought from a map: `[{ mapId, eventId, label }]`, a Battle Processing naming it, or an encounter list (eventId 0). */
    async troopUses(troopId){
        const out=[],infos=(this.parent.currentProject?.maps||this.db.data.mapInfos||[]).filter(Boolean);
        for(const info of infos){
            let map=null;try{map=await this.readMap(info.id);}catch(error){continue;}
            for(const event of (map.events||[]).filter(Boolean)){
                const fights=(event.pages||[]).some(page=>(page.list||[]).some(command=>command&&command.code===301&&command.parameters&&command.parameters[0]===0&&Number(command.parameters[1])===Number(troopId)));
                if(fights)out.push({mapId:info.id,eventId:event.id,map,event,label:`${info.name||('Map '+info.id)} · ${String(event.id).padStart(3,'0')}: ${event.name||''} (${event.x}, ${event.y})`});
            }
            if((map.encounterList||[]).some(entry=>entry&&Number(entry.troopId)===Number(troopId)))out.push({mapId:info.id,eventId:0,label:`${info.name||('Map '+info.id)} · ${this.text('Random encounters')}`});
        }
        return out;
    }
    /** The layout the game would make at a place with none kept: the player before the event, facing it; the enemies where it stands. */
    placeLayout(config,troopEditor,use){
        const R=window.Reactor3D,map=use.map,event=use.event;
        const faces=Number(event.pages?.[0]?.image?.direction)||2,d=10-faces,f=({2:[0,1],4:[-1,0],6:[1,0],8:[0,-1]})[d]||[0,-1],ahead=ReactorBattleData.HERE.ahead;
        const ground=(x,y)=>{try{const g=R?.groundHeightAt?R.groundHeightAt(map,x+.5,y+.5):0;return Number.isFinite(g)?g:0;}catch(error){return 0;}};
        const sizes=(troopEditor.currentTroop?.members||[]).map(member=>{try{const spec=R?.databaseModelSpec?R.databaseModelSpec('enemies',member.enemyId):null;return spec&&spec.size>0?spec.size:2;}catch(error){return 2;}});
        const layout=ReactorBattleData.hereLayout({x:event.x-f[0]*ahead,y:event.y-f[1]*ahead,d,actors:this.db.getMaxBattleMembers(),enemySizes:sizes,ground,camera:config.camera});
        return {type:'room',mapId:use.mapId,cameraSource:'custom',camera:layout.camera,actors:layout.actors,enemies:layout.enemies};
    }
    /** A place's layout, opened in the Battle Room setup on its map: kept, else laid out before the event (as the game would for a player there). */
    async setUpPlace(config,troopEditor,use,key){
        await this.assets();
        const kept=config.places&&config.places[key],place=kept?JSON.parse(JSON.stringify(kept)):this.placeLayout(config,troopEditor,use);
        this.herePreviewKey=key;
        const R=window.Reactor3D,ground=(x,y)=>{try{const g=R?.groundHeightAt?R.groundHeightAt(use.map,Math.round(x)+.5,Math.round(y)+.5):null;return Number.isFinite(g)?g:null;}catch(error){return null;}};
        await this.roomDialog(place,troopEditor,done=>{config.places||={};config.places[key]={type:'room',mapId:use.mapId,cameraSource:done.cameraSource||'custom',camera:done.camera,actors:done.actors,enemies:done.enemies};this.roomPanelRedraw?.();},{ground,title:'Battle Setup'});
    }
    /** The open project: the Database's copy, else the editor's (the map picker's 3D view asks before the Database is opened). */
    project() { return this.parent.currentProject || window.reactor?.projectController?.getCurrentProject?.() || null; }
    async readMap(id) {
        if(!id)return null;const fs=require('fs'),path=require('path'),dir=path.join(this.project().path,'data');
        const map=RRJson.parse(fs.readFileSync(path.join(dir,'Map'+String(id).padStart(3,'0')+'.json')));map.id=id;
        const file=path.join(dir,'Map'+String(id).padStart(3,'0')+'.r3d.json');map.reactor3d=fs.existsSync(file)?RRJson.parse(fs.readFileSync(file)):{};return map;
    }
    async assets() {
        const pc=window.reactor.projectController;await pc.mapEditor3D.ensureLibraries();
        if (!window.ReactorBattleRoomView) {
            const host=window.RPGReactorWebHost;
            if(host?.mode==='web')await pc.mapEditor3D.injectScriptUrl(host.assetUrl(host.projectRoot+'/js/reactor_battle_room.js'),'reactor_battle_room.js');
            else {const file=require('path').join(window.reactor.projectManager.getRuntimePath(),'reactor_battle_room.js');await pc.mapEditor3D.injectScript(require('fs').readFileSync(file,'utf8'),file);}
        }
        const project=this.project(),editor=this.parent.reactor3dEditor,fs=require('fs'),path=require('path');
        editor.projectController={getCurrentProject:()=>project,mapEditor3D:pc.mapEditor3D};
        return {
            tileSize:this.db.getSystem()?.tileSize||48,screenHeight:this.db.getSystem()?.advanced?.screenHeight||624,
            materials:map=>pc.mapEditor3D.loadMaterials(map),materialSettings:name=>pc.mapEditor3D.materialSettings?.[name]||null,
            muteMedia:true,mediaUrl:file=>{const image=/\.(png|jpe?g|webp|jxl)$/i.test(file),absolute=path.join(project.path,image?'img/pictures':'movies',file);return fs.existsSync(absolute)?RRAssetFiles.toUrl(absolute):'';},
            animation:id=>this.db.data.animations[id],effectUrl:name=>'file://'+path.join(project.path,'effects',name+'.efkefc'),
            image:(kind,name)=>new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve({image:img,width:img.naturalWidth,height:img.naturalHeight,isReady:()=>true,addLoadListener:fn=>fn()});img.onerror=()=>reject(Error('Missing '+kind+'/'+name));img.src=RRAssetFiles.imageUrlFor(path.join(project.path,'img',kind),name);}),
            model:async spec=>{
                // As the game draws it, not in the 3D Models page's studio form (Database3DEditor._loadTemplate).
                const template=await editor._loadTemplate({name:spec.name,ext:spec.ext,file:spec.file,texture:spec.texture},{studio:false});
                const file=path.join(project.path,'3d',spec.name,'model.json');
                return {template,sidecar:fs.existsSync(file)?RRJson.parse(fs.readFileSync(file)):{}};
            },warn:console.warn
        };
    }
    async loadRoomCast(view,draft,troopEditor,assets) {
        const project=this.parent.currentProject;
        const cast=[];
        for(const side of ['actors','enemies'])for(let i=0;i<(side==='actors'?this.db.getMaxBattleMembers():troopEditor.currentTroop.members.length);i++){
            if(view.disposed||this.parent.currentProject!==project)return cast;
            // Actors come from the battle test party (the System's testBattlers), as a battle test would field them, not the starting party.
            const id=side==='actors'?(troopEditor.battleTestParty?troopEditor.battleTestParty(this.db.getSystem(),this.db.getMaxBattleMembers())[i]?.actor?.id:this.db.getSystem()?.partyMembers?.[i]):troopEditor.currentTroop.members[i]?.enemyId;
            const item=side==='actors'?this.db.getActor(id):this.db.getEnemy(id);if(!item)continue;
            const graphic=ReactorBattleData.graphic(this.settings(),side,id,item,RRDatabase3DBindings.get(project.path,side,id,side==='actors'?'battler':undefined)),spec=graphic.type==='model'?graphic.model:null,key='cast:'+side+':'+i;
            if(spec){await view.addModel(key,spec,ReactorBattleData.position(draft,side,i));cast.push({key,side,index:i});}
            else if(graphic.name){try{const bitmap=await assets.image(graphic.folder,graphic.name),frame=ReactorBattleData.graphicFrame(graphic,bitmap.width,bitmap.height,'idle',0,side==='actors'?-90:90);cast.push({key,side,index:i,bitmap,frame,graphic});}catch(error){console.warn(error);}}
        }
        return cast;
    }
    /**
     * How many 60ths of a second to advance a room preview.
     *
     * A battle room advances exactly one frame per `view.render()`, and in game
     * that is called from the engine's fixed 60 fps update. A preview driven
     * straight off requestAnimationFrame therefore runs at the monitor's rate:
     * idle clips, autotile animation, effects and dissolves all played 2.4x too
     * fast on a 144 Hz screen, and at half speed on 30 Hz. The sequence preview
     * already works in real elapsed frames (`dt/1000*60`); this is the same
     * conversion for a renderer that counts whole frames instead of taking a
     * delta. The cap keeps a backgrounded tab or a stalled load from being
     * repaid all at once.
     */
    roomFrameSteps(clock,now) {
        const step=1000/60;
        if(clock.last===undefined){clock.last=now;return 1;}
        clock.owed=Math.min((clock.owed||0)+(now-clock.last),step*4);
        clock.last=now;
        const steps=Math.floor(clock.owed/step);
        clock.owed-=steps*step;
        return steps;
    }
    /**
     * One picture of a room preview per refresh. The room's clock advances by the 60ths owed (`steps`, once, as the
     * game's own room does with `owed`); on a refresh that owes none, the room is drawn again at the same moment, and
     * only when something moved (`moved`): the camera, or a unit being placed. The previews drew only on whole 60ths,
     * so on a 180 Hz screen the camera moved on every third refresh while it was dragged (troop 9's place on the map,
     * measured 2026-12-13: 540 refreshes, 180 pictures of 1.2 ms each), and a late refresh drew two to four pictures.
     */
    drawRoomFrame(view,steps,moved) {
        if(steps){view.owed=steps;view.render();return true;}
        if(!moved)return false;
        // The same moment again: the clock is put back the one frame render() adds, and effects are held.
        const paused=view.effectsPaused;view.effectsPaused=true;view.frame-=1;
        try{view.render();}finally{view.effectsPaused=paused;}
        return true;
    }
    /**
     * Several units at once (owner, 2026-12-13: move all seven party members together). The units whose markers lie
     * inside a box drawn on a preview: `points` [{side,index,x,y,visible}] in the preview's pixels, `a` and `b` its corners.
     */
    static unitsInBox(points,a,b) {
        const left=Math.min(a.x,b.x),right=Math.max(a.x,b.x),top=Math.min(a.y,b.y),bottom=Math.max(a.y,b.y);
        return points.filter(p=>p.visible!==false&&p.x>=left&&p.x<=right&&p.y>=top&&p.y<=bottom).map(p=>({side:p.side,index:p.index}));
    }
    /** The box being drawn, dashed over a light wash, in the preview's pixels. */
    drawSelectionBox(ctx,box,scale=1) {
        if(!box)return;const x=Math.min(box.x0,box.x1),y=Math.min(box.y0,box.y1),w=Math.abs(box.x1-box.x0),h=Math.abs(box.y1-box.y0);
        ctx.save();ctx.fillStyle='rgba(255,204,51,0.12)';ctx.fillRect(x,y,w,h);ctx.strokeStyle='#ffcc33';ctx.lineWidth=1.5*scale;ctx.setLineDash([6*scale,4*scale]);ctx.strokeRect(x+.5,y+.5,w,h);ctx.restore();
    }
    drawRoomCast(view,settings,cast) {
        for(const item of cast){
            const p=ReactorBattleData.position(settings,item.side,item.index);
            // Mirror (Battler Options) reverses the flip, as the game's room does (P.updateRoom).
            if(item.bitmap)view.billboard(item.key,item.bitmap.image,item.frame,{...p,flipX:(item.side==='actors'?p.facing>0:p.facing<0)!==!!item.graphic?.mirror},Math.max(.2,item.frame.height/48)*(item.graphic?.scale||1));
            else view.place(item.key,p);
        }
    }
    async previewTroop(troopEditor) {
        troopEditor._roomPreviewCleanup?.();
        const canvas=troopEditor.canvas,ctx=troopEditor.ctx,project=this.parent.currentProject;
        const config=this.settings().troops[troopEditor.currentTroopId];
        const party=()=>[this.db.getSystem()?.testBattlers,this.db.getSystem()?.partyMembers];let signature=JSON.stringify([config,troopEditor.currentTroop.members,party()]);
        let view,raf=0,disposed=false,stopPlacement=()=>{};
        const cleanup=()=>{disposed=true;stopPlacement();cancelAnimationFrame(raf);view?.dispose();this.views.delete(cleanup);
            if(troopEditor._roomPreviewCleanup===cleanup){troopEditor._roomPreviewCleanup=null;troopEditor._roomPreviewActive=false;troopEditor._renderRoomPreview=null;troopEditor._invalidateRoomOverlay=null;troopEditor._roomPreviewView=null;}};
        troopEditor._roomPreviewCleanup=cleanup;troopEditor._roomPreviewActive=true;this.views.add(cleanup);
        troopEditor.enemySpriteBounds=[];
        const current=()=>!disposed&&canvas.isConnected&&this.parent.currentProject===project;
        const message=text=>{ctx.fillStyle='#171a21';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.fillStyle='#ddd';ctx.font='18px sans-serif';ctx.fillText(this.text(text),20,32);};
        message('Loading…');
        troopEditor._renderRoomPreview=()=>{
            if(current()&&signature!==JSON.stringify([this.settings().troops[troopEditor.currentTroopId],troopEditor.currentTroop.members,party()]))troopEditor.loadAndRenderCanvas();
        };
        try{
            if(!config?.mapId){message('Choose a Battle Room map.');return;}
            // The map the battle starts on: the picked place it is fought, with its own layout or the one the game would make.
            let target=config,hereKey=null,map=null;
            if(Number(config.mapId)===-1){
                const uses=(await this.troopUses(troopEditor.currentTroopId)).filter(use=>use.eventId);if(!current())return;
                const use=uses.find(u=>u.mapId+':'+u.eventId===this.herePreviewKey)||uses[0];
                if(!use){message('Staged where the battle begins. No map event fights this troop yet.');return;}
                hereKey=use.mapId+':'+use.eventId;target=config.places?.[hereKey]||this.placeLayout(config,troopEditor,use);map=use.map;
            }
            map||=await this.readMap(config.mapId);const assets=await this.assets();if(!current())return;
            const settings=JSON.parse(JSON.stringify(target));
            view=new ReactorBattleRoomView(map,this.db.getTileset(map.tilesetId),settings,assets);await view.build();if(!current()){view.dispose();return;}
            const cast=await this.loadRoomCast(view,settings,troopEditor,assets);if(!current()){view.dispose();return;}
            troopEditor._roomPreviewView=view;view.resize(canvas.width,canvas.height);
            // Every unit of the cast can be placed here, the party (P1…) as well as the enemies (E1…): dragged, moved with
            // the arrow keys (Shift: a tile) and turned with Q and E (Shift: 45°), or typed in Position (unitFields).
            // On the map the battle starts on, a unit stays on the ground as it moves.
            const counts={actors:this.db.getMaxBattleMembers(),enemies:troopEditor.currentTroop.members.length};
            const groundAt=hereKey&&window.Reactor3D?.groundHeightAt?(x,y)=>{try{const g=Reactor3D.groundHeightAt(map,Math.round(x)+.5,Math.round(y)+.5);return Number.isFinite(g)?Math.round(g*1000)/1000:null;}catch(error){return null;}}:null;
            // A member picked in the Members list picks its enemy here too.
            const selection=()=>{const s=this.previewSelection,member=troopEditor.selectedMemberIndex;
                if(s&&s.index<counts[s.side]&&(member??null)===(s.member??null))return s;
                return {side:'enemies',index:Math.max(0,Math.min(counts.enemies-1,member??0)),member};};
            const select=(side,index)=>{this.previewSelection={side,index,member:side==='enemies'?index:troopEditor.selectedMemberIndex};if(side==='enemies'){troopEditor.selectedMemberIndex=index;troopEditor.highlightMemberRow?.(index);}this.drawUnitFields?.();};
            const commit=(side,index)=>{const into=hereKey?((config.places||={})[hereKey]||=target):config;into[side]||=[];
                for(let i=0;i<=index;i++)into[side][i]||=ReactorBattleData.position(settings,side,i);into[side][index]={...ReactorBattleData.position(settings,side,index)};
                if(hereKey&&!this.roomPanelKept?.(hereKey))this.roomPanelRedraw?.();signature=JSON.stringify([config,troopEditor.currentTroop.members,party()]);this.changed();};
            const setUnit=(side,index,change)=>{settings[side]||=[];for(let i=0;i<=index;i++)settings[side][i]||=ReactorBattleData.position(settings,side,i);
                const p={...settings[side][index],...change};p.x=Math.round(p.x*100)/100;p.y=Math.round(p.y*100)/100;p.facing=((Math.round(p.facing||0)+540)%360+360)%360-180;
                if(groundAt&&('x' in change||'y' in change)&&!('z' in change)){const g=groundAt(p.x,p.y);if(g!==null)p.z=g;}
                settings[side][index]=p;return p;};
            this.previewApi={counts,selection,select,position:(side,index)=>ReactorBattleData.position(settings,side,index),ground:groundAt,
                set:(side,index,change)=>{setUnit(side,index,change);commit(side,index);this.drawUnitFields?.();}};
            this.drawUnitFields?.();
            let drag=null,box=null;
            // Several units at once: a box drawn on empty space (or Shift-drag anywhere) picks every unit inside it, and
            // Shift-click adds one or takes it out. Dragging one of them, the arrow keys and Q/E move or turn them all.
            let group=[];
            const inGroup=(side,index)=>group.some(u=>u.side===side&&u.index===index);
            const members=()=>{const s=selection();return group.length>1&&inGroup(s.side,s.index)?group:[{side:s.side,index:s.index}];};
            const pointer=e=>{const r=canvas.getBoundingClientRect();return {x:(e.clientX-r.left)*view.width/r.width,y:(e.clientY-r.top)*view.height/r.height};};
            const markerAt=at=>{let found=null,distance=Infinity;
                for(const side of ['enemies','actors'])for(let i=0;i<counts[side];i++){
                    const p=view.project(ReactorBattleData.position(settings,side,i)),bounds=view.bounds('cast:'+side+':'+i),d=Math.hypot(at.x-p.x,at.y-p.y);
                    if((d<18*view.width/canvas.clientWidth||bounds&&at.x>=bounds.x&&at.x<=bounds.x+bounds.width&&at.y>=bounds.y&&at.y<=bounds.y+bounds.height)&&d<distance){found={side,index:i};distance=d;}
                }return found;};
            const down=e=>{
                if(e.button!==0||!current())return;
                const at=pointer(e),selected=markerAt(at);e.preventDefault();canvas.focus({preventScroll:true});
                if(e.shiftKey&&selected){
                    if(inGroup(selected.side,selected.index)){group=group.filter(u=>u.side!==selected.side||u.index!==selected.index);const s=selection();if(s.side===selected.side&&s.index===selected.index&&group.length)select(group[0].side,group[0].index);}
                    else{const s=selection();if(!group.length&&(s.side!==selected.side||s.index!==selected.index))group=[{side:s.side,index:s.index}];group.push(selected);select(selected.side,selected.index);}
                    moved=true;return;
                }
                if(!selected||e.shiftKey){box={x0:at.x,y0:at.y,x1:at.x,y1:at.y,add:e.shiftKey};canvas.setPointerCapture(e.pointerId);moved=true;return;}
                if(!inGroup(selected.side,selected.index))group=[];
                select(selected.side,selected.index);
                const start=ReactorBattleData.position(settings,selected.side,selected.index),hit=view.pick(at.x,at.y,start.z||0);if(!hit)return;
                drag={hit,start,units:members().map(u=>({...u,start:{...ReactorBattleData.position(settings,u.side,u.index)}})),changed:false};
                view.cameraFollowFrozen=true;canvas.setPointerCapture(e.pointerId);canvas.style.cursor='grabbing';
            };
            const move=e=>{
                if(box){const at=pointer(e);box.x1=at.x;box.y1=at.y;moved=true;return;}
                if(!drag)return;const at=pointer(e),hit=view.pick(at.x,at.y,drag.start.z||0);if(!hit)return;
                for(const u of drag.units)setUnit(u.side,u.index,{x:u.start.x+hit.x-drag.hit.x,y:u.start.y+hit.y-drag.hit.y});drag.changed=true;moved=true;
            };
            const up=e=>{
                if(e.pointerId!==undefined&&canvas.hasPointerCapture(e.pointerId))canvas.releasePointerCapture(e.pointerId);
                if(box){const held=box;box=null;moved=true;if(e.type==='pointercancel')return;
                    const points=[];for(const side of ['actors','enemies'])for(let i=0;i<counts[side];i++)points.push({side,index:i,...view.project(ReactorBattleData.position(settings,side,i))});
                    const inside=Math.hypot(held.x1-held.x0,held.y1-held.y0)<4?[]:BattlePresentationEditor.unitsInBox(points,{x:held.x0,y:held.y0},{x:held.x1,y:held.y1});
                    group=held.add?[...group,...inside.filter(u=>!inGroup(u.side,u.index))]:inside;
                    const s=selection();if(group.length&&!inGroup(s.side,s.index))select(group[0].side,group[0].index);
                    return;}
                if(!drag)return;const held=drag;drag=null;view.cameraFollowFrozen=false;view.cameraFollowResume=true;canvas.style.cursor='';
                if(e.type==='pointercancel'){for(const u of held.units)settings[u.side][u.index]=u.start;moved=true;}
                else if(held.changed){for(const u of held.units)commit(u.side,u.index);this.drawUnitFields?.();}
            };
            const key=e=>{
                if(!current()||e.ctrlKey||e.altKey||e.metaKey)return;const step=e.shiftKey?1:.1,turn=e.shiftKey?45:15,k=e.key.toLowerCase();
                const changeFor=p=>({ArrowLeft:{x:p.x-step},ArrowRight:{x:p.x+step},ArrowUp:{y:p.y-step},ArrowDown:{y:p.y+step}})[e.key]||(k==='q'?{facing:(p.facing||0)-turn}:k==='e'?{facing:(p.facing||0)+turn}:null);
                const units=members();if(!changeFor(ReactorBattleData.position(settings,units[0].side,units[0].index)))return;e.preventDefault();e.stopPropagation();
                for(const u of units){setUnit(u.side,u.index,changeFor(ReactorBattleData.position(settings,u.side,u.index)));commit(u.side,u.index);}
                this.drawUnitFields?.();moved=true;
            };
            canvas.addEventListener('keydown',key);
            for(const [type,fn] of [['pointerdown',down],['pointermove',move],['pointerup',up],['pointercancel',up],['lostpointercapture',up]])canvas.addEventListener(type,fn);
            stopPlacement=()=>{for(const [type,fn] of [['pointerdown',down],['pointermove',move],['pointerup',up],['pointercancel',up],['lostpointercapture',up],['keydown',key]])canvas.removeEventListener(type,fn);canvas.style.cursor='';if(this.previewApi?.counts===counts){this.previewApi=null;this.drawUnitFields?.();}};
            const clock={};let moved=false;
            troopEditor._invalidateRoomOverlay=()=>{moved=true;};
            if(troopEditor.showBattleUI && project && typeof require!=='undefined'){
                const path=require('path');
                troopEditor.loadBattleUIAssets(project,path,()=>{moved=true;});
            }
            // The canvas's CSS width sets the marker size; it is read when the
            // canvas reports a resize, not every frame (a forced layout each time).
            let cssWidth=Math.max(1,canvas.clientWidth);
            const sizeObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>{cssWidth=Math.max(1,canvas.clientWidth);}):null;
            sizeObserver?.observe(canvas);const stopMarkers=stopPlacement;stopPlacement=()=>{sizeObserver?.disconnect();stopMarkers();};
            const draw=(now=performance.now())=>{if(!current()){cleanup();return;}
                const steps=this.roomFrameSteps(clock,now);
                // The setup dialog owns the visible renderer while open.
                if((steps||moved)&&!document.querySelector('.rr-battle-room-modal')){
                    this.drawRoomCast(view,settings,cast);
                    for(const item of cast)if(item.side==='enemies'){const record=view.models.get(item.key)||view.billboards.get(item.key);if(record?.object)record.object.visible=!troopEditor.currentTroop.members[item.index]?.hidden;}
                    this.drawRoomFrame(view,steps,moved);moved=false;
                    ctx.clearRect(0,0,canvas.width,canvas.height);ctx.drawImage(view.renderer.domElement,0,0,canvas.width,canvas.height);
                    const scale=canvas.width/(sizeObserver?cssWidth:Math.max(1,canvas.clientWidth)),picked=selection();
                    for(const side of ['actors','enemies'])for(let i=0;i<counts[side];i++){
                        const at=ReactorBattleData.position(settings,side,i),p=view.project(at);if(!p.visible)continue;
                        const chosen=picked.side===side&&picked.index===i||group.length>1&&inGroup(side,i)&&inGroup(picked.side,picked.index);ctx.fillStyle=chosen?'#ffcc33':side==='actors'?'#5fb8ff':'#ff6680';
                        // The one picked shows which way it faces: a short line from its marker.
                        if(chosen){const r=(at.facing||0)*Math.PI/180,tip=view.project({...at,x:at.x+Math.sin(r)*.9,y:at.y+Math.cos(r)*.9});if(tip.visible){ctx.strokeStyle=ctx.fillStyle;ctx.lineWidth=2*scale;ctx.beginPath();ctx.moveTo(p.x,p.y);ctx.lineTo(tip.x,tip.y);ctx.stroke();}}
                        ctx.beginPath();ctx.arc(p.x,p.y,5*scale,0,Math.PI*2);ctx.fill();ctx.font=(12*scale)+'px sans-serif';ctx.fillText((side==='actors'?'P':'E')+(i+1),p.x+9*scale,p.y+4*scale);
                    }
                    this.drawSelectionBox(ctx,box,scale);
                    if(troopEditor.showBattleUI){
                        const setup=troopEditor.battleUISetup||troopEditor.refreshBattleUISetup();
                        if(setup){
                            const actorBounds=view.bounds('cast:actors:0');
                            const actorPt=view.project(ReactorBattleData.position(settings,'actors',0));
                            const actorTop=actorBounds
                                ? {x:Math.round(actorBounds.x+actorBounds.width/2),y:Math.round(actorBounds.y)}
                                : (actorPt?.visible ? {x:Math.round(actorPt.x),y:Math.round(actorPt.y-80*scale)} : null);
                            troopEditor.drawBattleUIOverlay(ctx,setup,{inRoom:true,actorTop});
                        }
                    }
                }
                raf=requestAnimationFrame(draw);
            };draw();
        }catch(error){view?.dispose();if(current())message('Room preview: '+error.message);}
    }
    cameraNavigation(view,changed) {
        // Reuse the map editor's orbit, pan, zoom and timed flight conventions.
        const navigation={camera:view.camera,flyKeys:new Set(),flyFast:false,flying(){return this.flyKeys.size>0;},zoomAnchor(){return null;}};
        navigation.begin=()=>{
            if(view.settings.cameraSource!=='custom')return false;
            const camera=view.camera,forward=camera.getWorldDirection(new THREE.Vector3());
            const distance=view.effectiveCamera?.distance||8;
            const focus=camera.position.clone().addScaledVector(forward,distance);
            navigation.view={target:{x:focus.x-.5,y:focus.y,z:focus.z-.5},distance,
                yaw:Math.atan2(forward.x,-forward.z)*180/Math.PI,pitch:Math.asin(-forward.y)*180/Math.PI};
            view.cameraFollowFrozen=false;view.cameraFollowResume=false;
            return true;
        };
        navigation.applyCamera=()=>{
            const c=navigation.view;
            Object.assign(view.settings.camera,{mode:view.settings.camera.mode==='cinematic'?'cinematic':'fixed',x:c.target.x,y:c.target.z,z:c.target.y,yaw:c.yaw,pitch:c.pitch,distance:c.distance,fov:view.camera.fov||view.effectiveCamera.fov});
            view.aim();changed();
        };
        for(const name of ['orbit','pan','zoom','stepFly'])navigation[name]=(...args)=>MapEditor3D.prototype[name].apply(navigation,args);
        return navigation;
    }
    async roomDialog(config,troopEditor,onOk,options={}) {
        const draft=JSON.parse(JSON.stringify(config)),{panel,body}=this.section(options.title||'Battle Room Setup');
        const modal=this.element('div','rr-battle-room-modal');panel.classList.add('rr-battle-room-dialog');modal.append(panel);document.body.append(modal);
        const workspace=this.element('div','rr-battle-workspace'),stage=this.element('div','rr-battle-stage'),inspector=this.element('div','rr-battle-inspector');workspace.append(stage,inspector);body.append(workspace);
        const message=this.element('p','','Loading…');stage.append(message);
        // The seven camera numbers stay folded until opened; the inspector is redrawn often and keeps the fold.
        let view,raf=0,stopNavigation=()=>{},refreshLanguage=()=>{},selected={side:'actors',index:0},dragging=false,cameraNumbersOpen=false;
        const cleanup=()=>{cancelAnimationFrame(raf);stopNavigation();window.removeEventListener('rr-language-changed',refreshLanguage);view?.dispose();modal.remove();this.views.delete(cleanup);};this.views.add(cleanup);
        // Cancel and OK at the bottom right, as in every dialog.
        const ok=this.button('OK',()=>{Object.assign(config,draft);onOk?.(config);this.changed();cleanup();troopEditor.loadAndRenderCanvas?.();});ok.className='rr-button-primary';
        const footer=this.element('div','rr-battle-toolbar rr-battle-room-footer');footer.append(this.button('Cancel',cleanup),ok);body.append(footer);
        try{
            const map=await this.readMap(config.mapId),assets=await this.assets();if(!modal.isConnected)return;
            view=new ReactorBattleRoomView(map,this.db.getTileset(map.tilesetId),draft,assets);await view.build();if(!modal.isConnected){view.dispose();return;}
            stage.replaceChildren(view.renderer.domElement);const overlay=this.element('canvas','rr-battle-markers');stage.append(overlay);overlay.tabIndex=0;
            const navigationHint=this.element('div','rr-battle-navigation-hint');stage.append(navigationHint);
            const actorCount=this.db.getMaxBattleMembers();
            const count=side=>side==='actors'?actorCount:troopEditor.currentTroop.members.length;
            // Camera navigation changes framing, never the implied formation.
            const materializeFormation=()=>{for(const side of ['actors','enemies'])for(let i=0;i<count(side);i++){
                draft[side]||=[];draft[side][i]||=ReactorBattleData.position(draft,side,i);
            }};
            materializeFormation();
            const position=()=>{draft[selected.side]||=[];return draft[selected.side][selected.index]||=ReactorBattleData.position(draft,selected.side,selected.index);};
            const cast=await this.loadRoomCast(view,draft,troopEditor,assets);
            if(!modal.isConnected){view.dispose();return;}
            const drawInspector=()=>{
                this.setText(navigationHint,draft.cameraSource==='custom'?'Drag empty space to orbit · Ctrl-drag to orbit over markers · Right-drag to pan · Shift-drag to pick several · Scroll to zoom · WASD move · Q/E height':'Use Map Camera · Choose Override for This Troop to navigate the camera');
                inspector.replaceChildren();this.field(inspector,'Selection',this.select([...Array(count('actors'))].map((_,i)=>['actors:'+i,this.message('Party Slot {n}',{n:i+1})]).concat([...Array(count('enemies'))].map((_,i)=>['enemies:'+i,this.message('Enemy {n}',{n:i+1})])),selected.side+':'+selected.index,value=>{const [side,index]=value.split(':');selected={side,index:Number(index)};drawInspector();}));
                for(const key of ['x','y','z','facing'])this.number(inspector,key==='facing'?'Facing':key.toUpperCase(),position()[key],value=>position()[key]=value,key==='facing'?1:.1);
                inspector.append(this.element('h4','','Camera'));
                this.field(inspector,'Camera Settings',this.select([['map','Use Map Camera'],['custom','Override for This Troop']],draft.cameraSource||'custom',value=>{if(value==='custom')Object.assign(draft.camera,view.effectiveCamera||view.cameraState(),{mode:'fixed'});draft.cameraSource=value;drawInspector();}));
                const effective=view.cameraState();
                if(draft.cameraSource==='map')inspector.append(this.element('p','rr-battle-help',this.message('Map camera: {mode}. Third/first person follows party slot 1.',{mode:this.text(this.cameraLabel(effective.mode))})));
                else this.field(inspector,'Mode',this.select([...Object.keys(Reactor3D.Camera.MODES).map(m=>[m,this.cameraLabel(m)]),['cinematic','Cinematic Cuts']],draft.camera.mode||'fixed',mode=>{const defaults=Reactor3D.Camera.MODES[mode]||{yaw:45,pitch:35,fov:40,distance:24};Object.assign(draft.camera,{mode,yaw:defaults.yaw,pitch:defaults.pitch,fov:defaults.fov,distance:defaults.distance||24});drawInspector();}));
                if(draft.cameraSource==='custom'&&draft.camera.mode==='cinematic')inspector.append(this.element('p','rr-battle-help','Cuts to the acting battler, then to the target as the hit lands, and back to this overview after the action.'));
                const numbers=this.element('details','rr-battle-camera-numbers');numbers.append(this.element('summary','','Exact camera values'));numbers.open=cameraNumbersOpen;numbers.ontoggle=()=>{cameraNumbersOpen=numbers.open;};inspector.append(numbers);
                for(const key of ['x','y','z','yaw','pitch','distance','fov']){
                    const input=this.number(numbers,({yaw:'Yaw',pitch:'Pitch¦angle',distance:'Distance',fov:'Field of View'})[key]||key.toUpperCase(),Math.round((draft.cameraSource==='map'?effective[key]:draft.camera[key]??effective[key])*1000)/1000,value=>draft.camera[key]=key==='distance'?Math.max(.5,value):key==='fov'?Math.max(5,Math.min(150,value)):key==='pitch'?Math.max(-89,Math.min(89,value)):value);
                    input.dataset.cameraField=key;input.disabled=draft.cameraSource==='map'&&['yaw','pitch','distance','fov'].includes(key);
                }
                inspector.append(this.button('Reset Formation',()=>{draft.actors=[];draft.enemies=[];materializeFormation();moved=true;drawInspector();}));
                inspector.append(this.element('p','rr-battle-help','Drag a marker to place it; Shift-drag a box round several, or Shift-click them, to move them together. Z sets height; camera controls change the view.'));
            };drawInspector();refreshLanguage=drawInspector;window.addEventListener('rr-language-changed',refreshLanguage);
            const syncCameraFields=()=>{
                const mode=[...inspector.querySelectorAll('select')].find(s=>[...s.options].some(o=>o.value==='fixed'));
                if(mode)mode.value=draft.camera.mode;
                for(const input of inspector.querySelectorAll('[data-camera-field]'))if(document.activeElement!==input)input.value=Math.round(draft.camera[input.dataset.cameraField]*1000)/1000;
            };
            // The camera's numbers are written once a picture, not on every pointer event (a mouse can send 1,000 a second).
            let moved=true;
            const navigation=this.cameraNavigation(view,()=>{moved=true;});
            let cameraDrag=null,box=null,dragUnits=null,group=[];
            // Several units at once: Shift-drag draws a box that picks every unit inside it, Shift-click adds one or takes
            // it out, and dragging one of the group moves them all (a plain drag on empty space still turns the camera).
            const inGroup=(side,index)=>group.some(u=>u.side===side&&u.index===index);
            const stopFly=()=>{navigation.flyKeys.clear();navigation._flewAt=null;};
            window.addEventListener('blur',stopFly);overlay.onblur=stopFly;
            stopNavigation=()=>{stopFly();window.removeEventListener('blur',stopFly);};
            overlay.onkeydown=e=>{
                const key=MapEditor3D.FLY_KEYS()[e.key.toLowerCase()];
                if(!key||e.ctrlKey||e.altKey||e.metaKey||draft.cameraSource!=='custom'||dragging)return;
                e.preventDefault();e.stopPropagation();
                if(!navigation.flying()){if(!navigation.begin())return;navigation._flewAt=null;}
                navigation.flyKeys.add(key);navigation.flyFast=e.shiftKey;
            };
            overlay.onkeyup=e=>{const key=MapEditor3D.FLY_KEYS()[e.key.toLowerCase()];if(key){e.preventDefault();e.stopPropagation();navigation.flyKeys.delete(key);}navigation.flyFast=e.shiftKey;};
            overlay.oncontextmenu=e=>e.preventDefault();
            overlay.onwheel=e=>{e.preventDefault();e.stopPropagation();if(!dragging&&navigation.begin())navigation.zoom(e.deltaY);};
            overlay.onpointerdown=e=>{
                if(![0,1,2].includes(e.button))return;
                overlay.focus({preventScroll:true});stopFly();
                const rect=overlay.getBoundingClientRect(),x=(e.clientX-rect.left)*view.width/rect.width,y=(e.clientY-rect.top)*view.height/rect.height;
                let nearest=null,dist=20;
                if(e.button===0&&!e.ctrlKey)for(const side of ['actors','enemies'])for(let i=0;i<count(side);i++){
                    const p=view.project(ReactorBattleData.position(draft,side,i)),d=Math.hypot(p.x-x,p.y-y);if(d<dist){dist=d;nearest={side,index:i};}
                }
                if(e.button===0&&e.shiftKey&&!e.ctrlKey&&nearest){
                    if(inGroup(nearest.side,nearest.index)){group=group.filter(u=>u.side!==nearest.side||u.index!==nearest.index);if(selected.side===nearest.side&&selected.index===nearest.index&&group.length)selected={...group[0]};}
                    else{if(!group.length&&(selected.side!==nearest.side||selected.index!==nearest.index))group=[{...selected}];group.push(nearest);selected=nearest;}
                    moved=true;drawInspector();e.preventDefault();e.stopPropagation();return;
                }
                if(e.button===0&&e.shiftKey&&!e.ctrlKey)box={x0:x,y0:y,x1:x,y1:y};
                else if(nearest){
                    if(!inGroup(nearest.side,nearest.index))group=[];
                    selected=nearest;dragging=true;view.cameraFollowFrozen=true;
                    const units=group.length>1?group:[nearest];
                    dragUnits=units.map(u=>{draft[u.side]||=[];const unit=draft[u.side][u.index]||=ReactorBattleData.position(draft,u.side,u.index);return {unit,x:unit.x,y:unit.y};});
                    drawInspector();
                }
                else if(navigation.begin())cameraDrag={x:e.clientX,y:e.clientY,pan:e.button!==0};
                else return;
                e.preventDefault();e.stopPropagation();overlay.setPointerCapture(e.pointerId);
            };
            overlay.onpointermove=e=>{
                if(cameraDrag){const dx=e.clientX-cameraDrag.x,dy=e.clientY-cameraDrag.y;cameraDrag.x=e.clientX;cameraDrag.y=e.clientY;navigation[cameraDrag.pan?'pan':'orbit'](dx,dy);return;}
                if(navigation.flying()){navigation.orbit(e.movementX,e.movementY);return;}
                const r=overlay.getBoundingClientRect(),px=(e.clientX-r.left)*view.width/r.width,py=(e.clientY-r.top)*view.height/r.height;
                if(box){box.x1=px;box.y1=py;moved=true;return;}
                if(!dragging)return;
                // Picked at the unit's own height (on a hill or a platform the floor at 0 lay off the cursor); on the map the
                // battle starts on it stays on the ground. The rest of a group move by the same step.
                const unit=position(),lead=dragUnits?.find(u=>u.unit===unit)||{unit,x:unit.x,y:unit.y},p=view.pick(px,py,unit.z||0);
                if(p){const dx=Math.round(p.x*10)/10-lead.x,dy=Math.round(p.y*10)/10-lead.y;
                    for(const u of dragUnits||[lead]){Object.assign(u.unit,{x:Math.round((u.x+dx)*10)/10,y:Math.round((u.y+dy)*10)/10});const g=options.ground?.(u.unit.x,u.unit.y);if(Number.isFinite(g))u.unit.z=Math.round(g*1000)/1000;}
                    moved=true;}
            };
            const endDrag=()=>{cameraDrag=null;
                if(box){const held=box;box=null;moved=true;
                    const points=[];for(const side of ['actors','enemies'])for(let i=0;i<count(side);i++)points.push({side,index:i,...view.project(ReactorBattleData.position(draft,side,i))});
                    const inside=Math.hypot(held.x1-held.x0,held.y1-held.y0)<4?[]:BattlePresentationEditor.unitsInBox(points,{x:held.x0,y:held.y0},{x:held.x1,y:held.y1});
                    group=[...group,...inside.filter(u=>!inGroup(u.side,u.index))];
                    if(group.length&&!inGroup(selected.side,selected.index))selected={...group[0]};
                    drawInspector();return;}
                if(!dragging)return;dragging=false;dragUnits=null;view.cameraFollowFrozen=false;view.cameraFollowResume=true;drawInspector();};
            overlay.onpointerup=endDrag;overlay.onpointercancel=endDrag;overlay.onlostpointercapture=endDrag;
            const clock={};
            // The stage is measured when it reports a resize rather than every frame.
            let stageSize=null;
            const stageObserver=typeof ResizeObserver!=='undefined'?new ResizeObserver(()=>{stageSize=null;}):null;
            stageObserver?.observe(stage);const stopDialogNavigation=stopNavigation;stopNavigation=()=>{stageObserver?.disconnect();stopDialogNavigation();};
            const draw=(now=performance.now())=>{if(!modal.isConnected){cleanup();return;}
                const steps=this.roomFrameSteps(clock,now);
                if(!stageSize||!stageObserver)stageSize={width:Math.max(1,stage.clientWidth),height:Math.max(1,stage.clientHeight)};
                const {width,height}=stageSize;
                if(view.width!==width||view.height!==height){view.resize(width,height);overlay.width=width;overlay.height=height;moved=true;}
                navigation.stepFly(now);
                const changed=moved;moved=false;
                if(changed)syncCameraFields();
                this.drawRoomCast(view,draft,cast);
                if(!this.drawRoomFrame(view,steps,changed)){raf=requestAnimationFrame(draw);return;}
                const ctx=overlay.getContext('2d');ctx.clearRect(0,0,width,height);
                // The picked unit is larger; the rest of a group are outlined in the same yellow as on the Troops page.
                for(const side of ['actors','enemies'])for(let i=0;i<count(side);i++){const p=view.project(ReactorBattleData.position(draft,side,i)),picked=selected.side===side&&selected.index===i;ctx.fillStyle=side==='actors'?'#55aaff':'#ff6677';ctx.beginPath();ctx.arc(p.x,p.y,picked?10:7,0,Math.PI*2);ctx.fill();if(group.length>1&&inGroup(side,i)){ctx.strokeStyle='#ffcc33';ctx.lineWidth=2.5;ctx.stroke();}ctx.fillStyle='#fff';ctx.font='12px sans-serif';ctx.fillText((side==='actors'?'P':'E')+(i+1),p.x+12,p.y+4);}
                this.drawSelectionBox(ctx,box);raf=requestAnimationFrame(draw);};draw();
        }catch(error){message.textContent=String(error.message||error);stage.replaceChildren(message);}
    }
    dispose() { for(const cleanup of [...this.views])cleanup(); }
}
