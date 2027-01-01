/** Original room furniture, appliances and working-space equipment. Meter
 * dimensions, closed joinery, separate cushions/doors/controls and PBR finishes
 * share the Prop Builder's recipe, history, preview and GLB saving path. */
(function(root){
    'use strict';
    const need=(name,file)=>root[name]||(typeof require==='function'?require(file):null);
    const CM=need('RRContainerMesh','./ContainerMesh.js'),CP=need('RRContainerPaint','./ContainerPaint.js'),Paint=need('RRPropPaint','./PropPaint.js'),Construction=need('RRFurnitureConstruction','./FurnitureConstruction.js'),Surface=need('RRConstructionSurface','../Character3D/ConstructionSurface.js'),Keycaps=need('RRPropKeycaps','./PropKeycaps.js'),Expansion=need('RRFurnitureExpansion','./FurnitureExpansion.js'),Craft=need('RRFurnitureCraft','./FurnitureCraft.js'),DisplayMotion=need('RRPropDisplayMotion','./PropDisplayMotion.js'),Joinery=need('RRFurnitureJoinery','./FurnitureJoinery.js');
    const {add,sub,scale,norm}=CM.vec;
    const FORMS=[
        ['chair','Dining chair','furniture',.50,.94,.55],['armchair','Armchair','furniture',.88,.90,.88],['sofa','Sofa','furniture',2.10,.88,.92],['bench','Bench','furniture',1.35,.48,.45],
        ['table','Dining table','furniture',1.50,.76,.90],['desk','Desk','furniture',1.35,.76,.68],['bed','Bed','furniture',1.55,.92,2.12],['cabinet','Cabinet','furniture',.90,1.05,.45],['bookshelf','Bookshelf','furniture',.92,1.85,.34],
        ['fridge','Refrigerator','appliances',.76,1.85,.72],['microwave','Microwave','appliances',.55,.34,.40],['tv','Television','electronics',1.25,.89,.25],['computer','Desktop computer','electronics',1.10,.64,.58],
        ['wallPanel','Sci-fi wall panel','scifi-interiors',1.10,1.70,.14],['console','Computer console','scifi-interiors',1.50,1.24,.85],['serverRack','Server rack','scifi-interiors',.72,1.82,.72],...Expansion.FORMS
    ];
    const BY_ID=new Map(FORMS.map(f=>[f[0],f])),STYLES=[['modern','Modern'],['rustic','Rustic'],['scifi','Sci-fi']];
    const clamp=(v,a,b,d)=>Number.isFinite(+v)?Math.max(a,Math.min(b,+v)):d;
    const color=(v,d)=>/^#[0-9a-f]{6}$/i.test(v)?v:d;
    function normalize(r={}){
        const form=BY_ID.has(r.form)?r.form:'chair',f=BY_ID.get(form),shellFinish=['standard','chrome'].includes(r.shellFinish)?r.shellFinish:form==='smartToilet'?'chrome':'standard';
        return{kind:'furniture',form,width:clamp(r.width,.25,4,f[3]),height:clamp(r.height,.20,3,f[4]),depth:clamp(r.depth,.08,2.5,f[5]),style:STYLES.some(s=>s[0]===r.style)?r.style:'modern',
            color:color(r.color,'#567a83'),frame:color(r.frame,'#765034'),trim:color(r.trim,'#272f36'),accent:color(r.accent,'#45bfd4'),details:r.details!==false,screen:r.screen!==false,animateScreen:r.animateScreen!==false,displaySpeed:clamp(r.displaySpeed,.25,3,1),hologram:r.hologram!==false,screenReadout:CP.cleanText(typeof r.screenReadout==='string'?r.screenReadout:form==='fabricator'?'ALLOY / BUILD 03 / 72%':form==='cryoPod'?'CORE -140 C / STASIS':form==='computer'?'PROJECT / WORKSPACE ONLINE':'STATUS / SYSTEM NOMINAL',64),screenText:CP.cleanText(typeof r.screenText==='string'?r.screenText:['patientMonitor','medBed','medStation'].includes(form)?'REACTOR / VITAL SIGNS':form==='scanner'?'DIAGNOSTIC / ONLINE':form==='smartToilet'?'FECAL ANALYSIS / SYSTEM READY':'REACTOR / SYSTEM READY',32),
            upholsteryMaterial:r.upholsteryMaterial==='leather'||r.upholsteryMaterial==null&&form==='officeChair'?'leather':'fabric',upholstery:['plain','tufted','channel'].includes(r.upholstery)?r.upholstery:'tufted',padding:clamp(r.padding,.65,1.5,1),roundness:clamp(r.roundness,.4,1.6,1),backHeight:clamp(r.backHeight,.65,1.2,1),armSize:clamp(r.armSize,.65,1.4,1),
            seats:Math.round(clamp(r.seats,1,5,3)),shelves:Math.round(clamp(r.shelves,2,7,4)),drawers:Math.round(clamp(r.drawers,1,5,3)),sections:Math.round(clamp(r.sections,1,4,2)),bookFill:clamp(r.bookFill,0,1,1),
            recline:clamp(r.recline,0,75,35),deckAngle:clamp(r.deckAngle,15,50,35),screens:Math.round(clamp(r.screens,1,3,2)),keyRows:Math.round(clamp(r.keyRows,3,6,4)),hardware:Math.round(clamp(r.hardware,0,6,3)),
            roughness:clamp(r.roughness,shellFinish==='chrome'?.06:.2,.95,shellFinish==='chrome'?.12:.55),frameMaterial:['wood','metal','painted'].includes(r.frameMaterial)?r.frameMaterial:'wood',
            shellFinish,
            baseStyle:['feet','plinth'].includes(r.baseStyle)?r.baseStyle:'feet',screenStyle:['status','radar','landscape','vitals'].includes(r.screenStyle)?r.screenStyle:form==='tv'?'landscape':['medBed','patientMonitor','medStation'].includes(form)?'vitals':'status'};
    }
    /** Each style's own finish, set when the style is picked (every color stays editable after):
     * modern teal fabric, walnut and steel; rustic oatmeal linen, dark oak and black iron, cream enamel
     * on appliances; sci-fi slate fabric on white composite shells, gunmetal trim and cyan light. */
    const LOOKS={
        modern:{soft:{color:'#567a83',frame:'#765034',trim:'#272f36',accent:'#45bfd4',frameMaterial:'wood'},tech:{color:'#b2bdc3',frame:'#4a5662',trim:'#4c565f',accent:'#45bfd4',frameMaterial:'wood'}},
        rustic:{soft:{color:'#a48a68',frame:'#5e3d24',trim:'#2e241c',accent:'#a87c3c',frameMaterial:'wood'},tech:{color:'#e6dac0',frame:'#6a4428',trim:'#4a3626',accent:'#b08440',frameMaterial:'wood'}},
        scifi:{soft:{color:'#33404c',frame:'#dfe5ea',trim:'#1a2128',accent:'#3fd6ff',frameMaterial:'painted'},tech:{color:'#dfe5ea',frame:'#38434e',trim:'#11161b',accent:'#3fd6ff',frameMaterial:'painted'}}
    };
    function styleLook(form,style){const f=BY_ID.get(form)||FORMS[0],technical=['appliances','electronics','scifi-interiors','medical'].includes(f[2]);return Object.assign({},(LOOKS[style]||LOOKS.modern)[technical?'tech':'soft']);}
    function fromPreset(id){const f=BY_ID.get(id)||FORMS[0],style=f[6]==='scifi'||f[2]==='scifi-interiors'?'scifi':f[6]==='fantasy'?'rustic':'modern';return normalize(Object.assign({form:f[0],style},styleLook(f[0],style),f[0]==='smartToilet'?{color:'#c5d3dc',frame:'#8d9ca8',trim:'#22303c',accent:'#50dfff',frameMaterial:'metal',shellFinish:'chrome',roughness:.12}:['bath','toilet','sink'].includes(f[0])?{color:'#e8e7df',roughness:.24}:f[0]==='cryoPod'?{color:'#486474',frame:'#718c99',trim:'#172b35',accent:'#65d9e7',frameMaterial:'metal',roughness:.38}:f[0]==='floorLamp'?{color:'#ddd3b7',accent:'#ffd29a',frame:'#8d969e',frameMaterial:'metal',roughness:.42}:f[0]==='officeChair'?{color:'#252d33',frame:'#85929a',trim:'#161d22',frameMaterial:'metal',upholstery:'channel',roughness:.46}:['medBed','ivStand','patientMonitor','medTrolley','surgicalLamp'].includes(f[0])?{color:'#dce5e7',frame:'#829da9',frameMaterial:'metal'}:{}));}
    /** A rounded cushion, keeping planar centers and soft corners rather
     * than inflating an ellipsoid. Normals follow its actual rounded surface. */
    function cushion(center,size,radius,upholstery='plain'){
        const h=size.map(q=>q/2),r=Math.min(radius,...h.map(q=>q*.8)),P=[],N=[],T=[],I=[];
        for(let axis=0;axis<3;axis++)for(const sign of [-1,1]){
            const u=(axis+1)%3,v=(axis+2)%3,coords=k=>{const edge=[-h[k],-h[k]+r*.08,-h[k]+r*.3,-h[k]+r*.6,-h[k]+r];const middle=Array.from({length:11},(_,i)=>(h[k]-r)*(i/6-5/6));return edge.concat(middle,edge.map(v=>-v).reverse());},A=coords(u),B=coords(v),base=P.length/3;
            for(const b of B)for(const a of A){const p=[0,0,0];p[axis]=sign*h[axis];p[u]=a;p[v]=b;const q=p.map((x,k)=>Math.max(-h[k]+r,Math.min(h[k]-r,x))),n=norm(sub(p,q));const at=add(q,scale(n,r));
                if(axis===h.indexOf(Math.min(...h))&&sign>0&&Math.abs(p[u])<h[u]-r&&Math.abs(p[v])<h[v]-r){
                    let sink=0,du=0,dv=0;
                    const targets=upholstery==='tufted'?[-.5,0,.5]:upholstery==='channel'?[-.65,-.32,0,.32,.65]:[];
                    for(const tu of targets)for(const tv of upholstery==='tufted'?[-.45,.45]:[0]){
                        const dx=(p[u]/h[u]-tu),dy=upholstery==='channel'?0:p[v]/h[v]-tv,sigma=upholstery==='channel'?.025:.045;
                        const d=h[axis]*.18*Math.exp(-(dx*dx+dy*dy)/sigma);sink+=d;du+=d*(-2*dx/sigma)/h[u];dv+=d*(-2*dy/sigma)/h[v];
                    }
                    at[axis]-=sink;n[u]=du;n[v]=dv;n[axis]=1;
                }
                P.push(...add(center,at));N.push(...norm(n));T.push(a/size[u]+.5,b/size[v]+.5);}
            for(let j=0;j+1<B.length;j++)for(let i=0;i+1<A.length;i++){const a=base+j*A.length+i,b=a+1,c=a+A.length,d=c+1;if(sign>0)I.push(a,b,c,b,d,c);else I.push(a,c,b,b,c,d);}
        }
        return{positions:Float32Array.from(P),normals:Float32Array.from(N),uvs:Float32Array.from(T),index:Uint32Array.from(I)};
    }
    function screenPicture(mode,on,text,live,readout){
        const width=1024,height=576,data=new Uint8Array(width*height*4),L=CP.layout(text),footer=CP.layout(readout||'');
        const textScale=Math.min(5,(width-112)/Math.max(1,L.width+1)),textX=56,textY=42;
        for(let py=0;py<height;py++)for(let px=0;px<width;px++){
            const x=px/2,y=py/2;
            let c=[7,17,27];
            if(on&&mode==='landscape'){
                const mountain=288*(.60+.09*Math.sin(x*.022)+.04*Math.sin(x*.051));
                c=y<mountain?[35+y*.20,62+y*.22,100+y*.24]:[25,48,59];if(Math.hypot(x-360,y-86)<34)c=[232,169,94];
                if(y>288*.81)c=[26,55+(y%3)*2,72];
            }else if(on&&mode==='vitals'){
                c=[5,20,24];if(x%24<1||y%24<1)c=[11,38,40];
                const q=((x-30)%140+140)%140,beat=90-10*Math.exp(-Math.pow((q-34)/8,2))+22*Math.exp(-Math.pow((q-57)/3,2))-56*Math.exp(-Math.pow((q-63)/2.5,2))+23*Math.exp(-Math.pow((q-70)/4,2))-12*Math.exp(-Math.pow((q-94)/12,2));
                if(x>30&&x<480&&Math.abs(y-beat)<1.4)c=[89,227,157];
                if(x>30&&x<480&&Math.abs(y-(177+7*Math.sin(x*.045)))<1.3)c=[89,185,222];
                if(x>30&&x<480&&Math.abs(y-(235+4*Math.sin(x*.025)))<1.3)c=[219,188,102];
            }else if(on&&mode==='radar'){
                const dx=x-256,dy=(y-144)*1.25,d=Math.hypot(dx,dy),a=Math.atan2(dy,dx);
                if(d<123){c=[7,28,28];if(Math.abs(d%30-15)<1||Math.abs(dx)<1||Math.abs(dy)<1)c=[30,83,77];if(a>.2&&a<.23)c=[78,195,152];}
                if([[204,109],[290,178],[335,112]].some(([a,b])=>Math.hypot(x-a,y-b)<3))c=[180,223,140];
            }else if(on){
                const line=x===18||x===512-19||y===18||y===288-19;
                if(line||y>48&&y<51)c=[40,134,157];
                // Header is composited below on every screen design.
                if(x>34&&x<210&&y>76&&y<234){const yy=(y-76)%28;if(yy<12&&x<70+Math.floor((y-76)/28)*22)c=[37,125,149];}
                if(x>252&&x<466&&y>81&&y<228){if(y%24<2||x%36<2)c=[18,54,71];if(Math.abs(y-(154+35*Math.sin(x*.04)))<2)c=[91,202,188];}
            }
            if(live&&on&&py>=100){c=[7,19,27];if(px%64<1||py%64<1)c=[16,43,54];}if(on&&text&&py<86){c=[7,17,27];const coverage=CP.coverage(L,(px-textX)/textScale,(py-textY)/textScale,.90,false,0,1/textScale);c=c.map((v,k)=>v+([170,234,242][k]-v)*coverage);}
            if(on&&readout&&py>height-72){const size=Math.min(4,(width-112)/Math.max(1,footer.width+1)),a=CP.coverage(footer,(px-56)/size,(py-(height-53))/size,.86,false,0,1/size);c=[7+115*a,17+174*a,27+163*a];}
            const i=(py*width+px)*4;data.set([...c.map(v=>Math.round(v)),255],i);
        }return{name:'furniture-screen.png',width,height,data};
    }
    function build(input,cache={},options={}){
        const r=normalize(input),W=r.width,H=r.height,D=r.depth,groups=new Map(),textures={},liveScreens=[],riggedParts=[],sidecarAnims=[],sidecarEffects=[];
        let activeRig=null;
        const rig=(prefix,boneName,pivot,fn)=>{
            let entry=riggedParts.find(e=>e.prefix===prefix);
            if(!entry){entry={prefix,boneName,pivot:pivot.slice(),boneIndex:0};riggedParts.push(entry);}
            const prev=activeRig;activeRig=entry;try{return fn();}finally{activeRig=prev;}
        };
        const anim=rule=>sidecarAnims.push(rule);
        const effect=eff=>sidecarEffects.push(eff);
        const put=(kind,m)=>{const key=activeRig?activeRig.prefix+'\0'+kind:kind;if(!groups.has(key))groups.set(key,[]);groups.get(key).push(m);return m;};
        const box=(kind,p,s,b=.008)=>put(kind,Math.min(...s)>.025?CM.roundedBox(p,s,b*r.roundness):CM.chamferBox(p,s,b*r.roundness));
        const pad=(p,s,b=.04)=>{
            const mesh=put('fabric',cushion(p,s,b*r.roundness,(s.indexOf(Math.min(...s))===1&&p[1]>H*.3||s.indexOf(Math.min(...s))===2&&p[1]>H*.5)?r.upholstery:'plain'));
            if(r.details){const axis=s.indexOf(Math.min(...s)),u=(axis+1)%3,v=(axis+2)%3,rad=Math.min(b*r.roundness,...s.map(q=>q*.4)),path=[];
                for(let i=0;i<=64;i++){const a=i/64*Math.PI*2,q=p.slice(),x=Math.cos(a),y=Math.sin(a);q[axis]+=s[axis]*.36;q[u]+=Math.sign(x)*Math.abs(x)**.20*(s[u]/2-rad*.35);q[v]+=Math.sign(y)*Math.abs(y)**.20*(s[v]/2-rad*.35);path.push(q);}put('seam',CM.sweep(path,.0013,8,false));
            }return mesh;
        };
        const bar=(kind,a,b,rad=.014)=>put(kind,CM.sweep([a,b],rad,20,true));
        const frame=(kind,o,u,v,w,h,border,depth=.018)=>{
            const F=CM.frame(o,u,v),bezel=CM.bezel(F,w,h,depth,border,.005);put(kind,bezel.housing);put('dark',bezel.floor);return F;
        };
        const screen=(o,u,v,w,h)=>{
            const F=frame('trim',o,u,v,w,h,.014,.018),m=CM.plate(F,0,0,w-.03,h-.03,.015);put('screen',m);liveScreens.push(m);
        };
        const bolt=(p,n=[0,0,1])=>{if(r.details){const F=CM.frame(p,n[0]?[0,0,-n[0]]:[n[2],0,0],[0,1,0]);put('metal',CM.revolveOn(F,0,0,[[0,0],[.005,0],[.005,.002],[.004,.003],[0,.003]],16));put('dark',CM.slab(CM.rect(0,0,.005,.0008),{...F,o:add(F.o,scale(F.n,.0031))},.0004,0,true));}};
        const feet=(y=.07)=>{
            // Sci-fi floats on a dark recessed plinth ringed with light; rustic stands on turned bun feet.
            if(r.style==='scifi'){box('dark',[0,y/2,0],[W*.84,y,D*.80],.01);box('light',[0,y*.2,D*.40+.003],[W*.80,.008,.004],.002);for(const sx of [-1,1])box('light',[sx*(W*.42+.003),y*.2,0],[.004,.008,D*.76],.002);return;}
            if(r.style==='rustic'&&r.baseStyle!=='plinth'){const rad=Math.min(.045,W*.09,D*.10);for(const sx of [-1,1])for(const sz of [-1,1])put('frame',CM.revolveOn(CM.frame([sx*W*.40,0,sz*D*.38],[1,0,0],[0,0,-1]),0,0,[[0,0],[rad*.7,0],[rad,y*.3],[rad*.95,y*.6],[rad*.65,y*.85],[rad*.75,y],[0,y]],20));return;}
            if(r.baseStyle==='plinth'){box('trim',[0,y/2,0],[W*.82,y,D*.78],.012);return;}for(const sx of [-1,1])for(const sz of [-1,1])box('trim',[sx*W*.40,y/2,sz*D*.38],[Math.min(.055,W*.10),y,Math.min(.055,D*.12)],.004);};
        const legs=(seatY)=>{if(r.style==='scifi')return;for(const sx of [-1,1])for(const sz of [-1,1]){
            const top=[sx*W*.37,seatY,sz*D*.34],bottom=[sx*W*.43,.018,sz*D*.40];if(r.style==='rustic'){const length=top[1]-bottom[1],rad=Math.min(.030,W*.06);put('frame',CM.revolveOn(CM.frame(bottom,[1,0,0],CM.vec.cross(norm(sub(top,bottom)),[1,0,0])),0,0,[[0,0],[rad*.70,0],[rad*.70,length*.09],[rad,length*.12],[rad*.80,length*.18],[rad*.65,length*.70],[rad,length*.77],[rad,length],[0,length]],32));}else bar('metal',bottom,top,Math.min(.023,W*.045));
            box('trim',[bottom[0],.009,bottom[2]],[.038,.018,.038],.004);
        }};
        const vent=(x,y,z,w,h,kind='dark')=>{if(r.details)for(let i=0;i<7;i++)box(kind,[x,y+(i-3)*h/8,z],[w,h/22,.006],.001);};
        // Sci-fi appliances and electronics are built whole: rounded composite shells, floating
        // bezel-less displays with a halo, thick light strips, seams, fins and pedestal or wall bases.
        const sci=r.style==='scifi'&&['fridge','microwave','tv','computer','wallPanel','console','serverRack'].includes(r.form);
        const L=(p,s)=>box('light',p,s,.003),seam=(p,s)=>box('dark',p,s,.0005);
        const holo=(o,w,h,glow=true)=>{const F=CM.frame(o,[1,0,0],[0,1,0]);box('trim',[o[0],o[1],o[2]-.012],[w+.012,h+.012,.018],.008);const m=put('screen',CM.plate(F,0,0,w,h,.0015));
            if(glow){box('trim',[o[0],o[1],o[2]-.024],[w*.92,h*.88,.004],.002);for(const s of [-1,1]){L([o[0],o[1]+s*h*.45,o[2]-.027],[w*.86,.006,.003]);L([o[0]+s*w*.45,o[1],o[2]-.027],[.006,h*.86,.003]);}L([o[0],o[1]-h/2-.009,o[2]-.004],[w*.8,.012,.008]);}return m;};
        const fins=(x,y,z,w,h,n,axis='x')=>{for(let i=0;i<n;i++){const t=(i/(n-1)-.5);box('trim',axis==='x'?[x+t*w,y,z]:[x,y+t*h,z],axis==='x'?[.012,h,.02]:[w,.012,.02],.003);}};
        const ring=(c,rad,y0,y1,kind='light')=>put(kind,CM.revolveOn(CM.frame(c,[1,0,0],[0,0,-1]),0,0,[[rad*.9,y0],[rad,y0],[rad,y1],[rad*.9,y1],[rad*.9,y0]],40));
        const disc=(c,rad,h,kind='trim')=>put(kind,CM.revolveOn(CM.frame(c,[1,0,0],[0,0,-1]),0,0,[[0,0],[rad,0],[rad,h*.6],[rad*.85,h],[0,h]],40));
        // Craft is the casework for every style but two: a Sci-fi television or computer keeps its own holo build below.
        const crafted=Craft.IDS.has(r.form)&&!(sci&&['tv','computer'].includes(r.form));
        const joined=Joinery.IDS.has(r.form);
        if(!crafted&&!joined){
        if(sci&&r.form==='fridge'){
            // A rounded cryo cabinet: one tall door with a frosted viewport, a status display, a recessed lit grip.
            feet(.05);box('paint',[0,H/2+.025,0],[W,H-.05,D],.09);
            rig('Door','Door',[-W*.43,H*.5,D/2+.012],()=>{
                box('paint',[0,H*.5,D/2+.012],[W*.86,H*.86,.04],.06);
                box('dark',[0,H*.6,D/2+.033],[W*.56,H*.34,.012],.05);box('glass',[0,H*.6,D/2+.04],[W*.5,H*.3,.008],.045);
                for(const s of [-1,1]){L([s*W*.3,H*.6,D/2+.04],[.014,H*.34,.008]);}L([0,H*.6+H*.17+.012,D/2+.04],[W*.6,.014,.008]);L([0,H*.6-H*.17-.012,D/2+.04],[W*.6,.014,.008]);
                holo([0,H*.86,D/2+.04],W*.5,H*.07,false);
                box('dark',[W*.36,H*.5,D/2+.034],[.03,H*.36,.01],.006);L([W*.36,H*.5,D/2+.04],[.012,H*.32,.006]);
                fins(0,H*.15,D/2+.04,W*.6,H*.08,9);
            });
            anim({name:'Open',type:'pose',trigger:'action',part:'Door',period:32,stay:true,keys:[{at:0,rotate:[0,0,0]},{at:1,rotate:[0,-100,0],ease:'out'}]});
            anim({name:'Close',type:'pose',trigger:'action',part:'Door',period:28,stay:true,keys:[{at:0,rotate:[0,-100,0]},{at:1,rotate:[0,0,0],ease:'in'}]});
            for(const s of [-1,1])L([s*W*.445,H*.5,D/2+.02],[.016,H*.82,.02]);
            for(const s of [-1,1])for(const y of [H*.25,H*.5,H*.75])seam([s*(W/2+.001),y,0],[.003,.008,D*.84]);
            seam([0,H-.001,0],[W*.84,.003,D*.6]);
        }
        if(sci&&r.form==='microwave'){
            // A rounded pod: a lit round-cornered viewport, a vertical holo control strip, fins on top, skid feet.
            for(const s of [-1,1])box('trim',[s*W*.34,.012,0],[W*.14,.024,D*.86],.008);
            box('paint',[0,H/2+.02,0],[W,H-.03,D],.07);
            rig('Door','Door',[-W*.43,H*.52,D/2+.008],()=>{
                box('dark',[-W*.1,H*.52,D/2+.004],[W*.66,H*.7,.012],.04);box('glass',[-W*.1,H*.52,D/2+.011],[W*.6,H*.62,.006],.035);
                L([-W*.1,H*.52+H*.35+.008,D/2+.012],[W*.6,.012,.008]);L([-W*.1,H*.52-H*.35-.008,D/2+.012],[W*.6,.012,.008]);
            });
            anim({name:'Open',type:'pose',trigger:'action',part:'Door',period:26,stay:true,keys:[{at:0,rotate:[0,0,0]},{at:1,rotate:[0,-100,0],ease:'out'}]});
            anim({name:'Close',type:'pose',trigger:'action',part:'Door',period:24,stay:true,keys:[{at:0,rotate:[0,-100,0]},{at:1,rotate:[0,0,0],ease:'in'}]});
            holo([W*.34,H*.55,D/2+.016],W*.14,H*.5,false);L([W*.34,H*.2,D/2+.012],[W*.1,.012,.008]);
            fins(0,H+.008,-D*.15,W*.6,.016,10);
            for(const s of [-1,1])seam([s*(W/2+.001),H*.5,0],[.003,H*.6,.006]);
        }
        if(sci&&r.form==='tv'){
            // A thin bezel-less panel floating over a light-ringed pedestal.
            const sy=H*.6,sh=H*.68,bottom=sy-sh/2;liveScreens.push(holo([0,sy,0],W*.98,sh*.97));
            disc([0,0,0],Math.min(W*.2,.24),.03);ring([0,0,0],Math.min(W*.2,.24)+.004,.006,.02);
            box('trim',[0,(bottom-.05+.03)/2,-.02],[.05,bottom-.05-.03,.035],.012);
            put('light',CM.revolveOn(CM.frame([0,bottom-.05,-.02],[1,0,0],[0,0,-1]),0,0,[[0,0],[.03,0],[.03,.012],[0,.012]],24));
            box('trim',[0,bottom-.012,-.025],[W*.3,.016,.03],.006);
        }
        if(sci&&r.form==='computer'){
            // A floating holo monitor on an arm, a sleek finned tower with a lit spine, a low keyboard slab.
            const x=-W*.17,cy=H*.66,mw=W*.63,mh=H*.61;liveScreens.push(holo([x,cy,-D*.12],mw*.98,mh*.95));
            disc([x,0,-D*.13],Math.min(.12,mw*.2),.022);bar('trim',[x,.02,-D*.15],[x,cy-mh/2-.03,-D*.15],.014);ring([x,0,-D*.13],Math.min(.12,mw*.2)+.004,.004,.016);
            box('paint',[W*.35,H*.46,-D*.1],[W*.22,H*.86,D*.66],.05);L([W*.35,H*.46,D*.235],[.016,H*.74,.01]);
            for(const s of [-1,1])fins(W*.35+s*W*.112,H*.46,-D*.1,.02,H*.6,8,'y');
            for(let k=0;k<4;k++)seam([W*.35,H*(.15+k*.2),D*.231],[W*.2,.003,.003]);
            box('trim',[-W*.16,.014,D*.32],[W*.59,.028,D*.27],.012);L([-W*.16,.004,D*.32+D*.135],[W*.55,.008,.008]);
            if(r.details)textures['furniture-key-legends.png']=Keycaps.build(CM.frame([-W*.16,.028,D*.32],[1,0,0],[0,0,-1]),W*.57,D*.24,r.keyRows,put,.012);
            put('trim',cushion([W*.20,.0275,D*.35],[.058,.055,.095],.025));L([W*.20,.056,D*.35],[.012,.004,.05]);
        }
        if(sci&&r.form==='wallPanel'){
            // A chamfered wall-mounted hull plate, an inset holo screen, light rails, a finned vent, panel seams.
            const c=Math.min(W,H)*.14,F=CM.frame([0,0,-D/2],[1,0,0],[0,1,0]),hw=W/2;
            put('paint',CM.slab([-hw+c,0,hw-c,0,hw,c,hw,H-c,hw-c,H,-hw+c,H,-hw,H-c,-hw,c],F,D,.012,true));
            box('trim',[0,H*.5,D/2+.006],[W*.82,H*.86,.014],.02);
            holo([-W*.08,H*.64,D/2+.03],W*.58,H*.4);
            for(let j=0;j<4;j++){box('dark',[W*.31,H*(.5+j*.1),D/2+.016],[W*.13,.03,.01],.006);L([W*.31,H*(.5+j*.1),D/2+.022],[W*.09,.012,.006]);}
            fins(-W*.05,H*.22,D/2+.022,W*.6,H*.14,12);
            for(const s of [-1,1])L([s*(W*.43),H*.5,D/2+.012],[.016,H*.7,.012]);
            seam([0,H*.4,D/2+.014],[W*.8,.003,.003]);seam([W*.22,H*.62,D/2+.014],[.003,H*.4,.003]);
        }
        if(sci&&r.form==='serverRack'){
            // A rounded rack on a floating plinth: glowing drive bays behind a smoked glass door frame, lit rails, roof fins.
            feet(.05);box('trim',[0,H/2+.025,0],[W,H-.05,D],.05);
            for(let j=0;j<7;j++){const y=H*(.14+j*.115);box('dark',[0,y,D/2+.003],[W*.8,H*.098,.02],.008);
                for(let k=0;k<6;k++){const x=(k-2.5)*W*.12;box('paint',[x,y,D/2+.012],[W*.1,H*.084,.012],.004);L([x,y-H*.03,D/2+.02],[W*.06,.008,.004]);}
                L([-W*.43,y,D/2+.02],[.012,H*.07,.006]);}
            for(const s of [-1,1])box('glass',[s*W*.45,H*.53,D/2+.03],[.03,H*.9,.02],.008);for(const y of [H*.075,H*.98])box('glass',[0,y,D/2+.03],[W*.93,.03,.02],.008);
            for(const s of [-1,1])L([s*W*.485,H*.53,D*.3],[.016,H*.86,.016]);
            fins(0,H+.01,0,W*.7,.02,9);
            for(const s of [-1,1])for(const y of [H*.33,H*.66])seam([s*(W/2+.001),y,0],[.003,.008,D*.9]);
        }
        if(sci&&r.form==='console'){
            // A pedestal console: the angled deck on a waisted column, a light-ringed foot, floating holo screens on stems.
            const angle=r.deckAngle*Math.PI/180,reach=Math.min(D*.65,H*.65),origin=[0,H*.62,D*.09],v=[0,Math.sin(angle),-Math.cos(angle)],normal=[0,Math.cos(angle),Math.sin(angle)],top=origin[1]+reach*.5*Math.sin(angle);
            box('trim',[0,.03,-D*.04],[W*.7,.06,D*.62],.03);L([0,.03,-D*.04+D*.31+.004],[W*.62,.014,.008]);for(const s of [-1,1])L([s*(W*.35+.004),.03,-D*.04],[.008,.014,D*.55]);
            box('paint',[0,H*.33,-D*.06],[W*.42,H*.52,D*.38],.07);
            // Twin swept blades carry the deck's corners down to the foot, each with a lit seam.
            for(const s of [-1,1]){box('paint',[s*W*.34,(.05+H*.56)/2,-D*.035],[.06,H*.56-.05,D*.6],.025);L([s*(W*.34+.031),H*.3,-D*.035],[.008,H*.4,.014]);}L([0,H*.33,-D*.06+D*.19+.004],[.018,H*.4,.01]);
            for(const s of [-1,1])fins(s*(W*.21+.01),H*.33,-D*.06,.02,H*.36,7,'y');
            box('paint',[0,H*.58,-D*.04],[W*.92,H*.06,D*.6],.03);L([0,H*.55,-D*.04+D*.3+.004],[W*.86,.014,.008]);
            const Fd=frame('trim',origin,[1,0,0],v,W,reach,.022,.03);
            put('dark',CM.slab(CM.rect(0,0,W-.045,reach-.045),Fd,.032,.004,true));
            if(r.details)textures['furniture-key-legends.png']=Keycaps.build({...Fd,o:add(Fd.o,scale(normal,.031))},W*.74,reach*.48,r.keyRows,put,.009);
            if(r.details)for(let j=0;j<r.hardware;j++)put('light',CM.revolveOn({...Fd,o:add(Fd.o,scale(normal,.032))},(j-(r.hardware-1)/2)*W*.10,reach*.37,[[.012,0],[.012,.006],[.010,.009],[0,.009]],12));
            const sw=W*.92/r.screens,sh=Math.min(H*.27,sw*.62),sy=Math.max(H*.92,top+sh*.6);
            for(let j=0;j<r.screens;j++){const x=(j-(r.screens-1)/2)*sw;bar('trim',[x,top-.02,-D*.28],[x,sy-sh/2-.02,-D*.28],.012);liveScreens.push(holo([x,sy,-D*.28],sw*.9,sh*.9));}
        }
        if(['chair','bench','table','desk'].includes(r.form)){
            const seatY=r.form==='chair'?H*.47:r.form==='bench'?H-.07:H-.055;legs(seatY);
            box('wood',[0,seatY,0],[W,.045,D],.009);
            for(const sx of [-1,1])box('wood',[sx*W*.35,seatY-.06,0],[.035,.09,D*.72],.004);
            if(r.form==='chair'){
                for(const sx of [-1,1])bar('wood',[sx*W*.38,seatY,-D*.36],[sx*W*.38,H-.035,-D*.47],.021);
                box('wood',[0,H-.045,-D*.44],[W*.88,.075,.045],.012);
                if(r.style==='rustic')for(let j=-1;j<=1;j++)bar('wood',[j*W*.20,seatY+.04,-D*.38],[j*W*.20,H-.08,-D*.44],.014);
                else{pad([0,H*.74,-D*.40],[W*.76,H*.29,.065],.028);pad([0,seatY+.007+.03*r.padding,0],[W*.89,.06*r.padding,D*.88],.023);}
            }
            if(r.form==='bench')pad([0,seatY+.005+.035*r.padding,0],[W*.95,.07*r.padding,D*.89],.025);
            if(r.form==='desk'){
                box('wood',[W*.31,(H*.09+H-.065)/2,-D*.03],[W*.28,H-.065-H*.09,D*.85],.008);
                for(let j=0;j<r.drawers;j++){
                    const step=H*.66/r.drawers,y=H*.14+step*(j+.5),draw=()=>{
                        box('wood',[W*.31,y,D*.405],[W*.255,step-.008,.022],.006);
                        bar('metal',[W*.26,y,D*.431],[W*.36,y,D*.431],.006);
                        if(j===r.drawers-1){
                            const trayD=D*.46,trayH=Math.max(.025,step*.68),trayW=W*.22,trayY=y-step*.06,trayZ=D*.40-trayD/2;
                            box('wood',[W*.31,trayY-trayH/2+.006,trayZ],[trayW,.012,trayD],.002);
                            for(const sx of [-1,1])box('wood',[W*.31+sx*(trayW/2-.006),trayY,trayZ],[.012,trayH,trayD],.002);
                            box('wood',[W*.31,trayY,trayZ-trayD/2+.006],[trayW,trayH,.012],.002);
                        }
                    };
                    if(j===r.drawers-1){
                        rig('Top drawer','TopDrawer',[W*.31,y,D*.405],draw);
                        anim({name:'Open',type:'pose',trigger:'action',part:'Top drawer',period:24,stay:true,moveMeters:[0,0,D*.36],keys:[{at:0,move:[0,0,0]},{at:1,move:[0,0,1],ease:'out'}]});
                        anim({name:'Close',type:'pose',trigger:'action',part:'Top drawer',period:22,stay:true,moveMeters:[0,0,D*.36],keys:[{at:0,move:[0,0,1]},{at:1,move:[0,0,0],ease:'in'}]});
                    }else draw();
                }
            }
        }
        if(['sofa','armchair'].includes(r.form)){
            feet(H*.115+.008);const arm=Math.min(.18*r.armSize,W*.22),n=r.form==='sofa'?r.seats:1,inside=W-arm*2;
            pad([0,H*.25,0],[W-.025,H*.27,D-.03],.06);
            for(const s of [-1,1])pad([s*(W-arm)/2,H*.47,0],[arm,H*.56,D*.96],.055);
            pad([0,H*(.32+.32*r.backHeight),-D*.37],[W-arm*.7,H*.64*r.backHeight,D*.23],.055);
            for(let j=0;j<n;j++){
                const x=(j-(n-1)/2)*inside/n,cw=inside/n-.012;
                pad([x,H*.43,D*.055],[cw,H*.16*r.padding,D*.72],.045);
                pad([x,H*(.5+.23*r.backHeight),-D*.255],[cw,H*.47*r.backHeight,D*.19*r.padding],.045);
                if(r.details){const y=H*(.43+.08*r.padding)+.002,z=D*.055,ww=cw*.47,dd=D*.32,path=[];for(let k=0;k<=48;k++){const a=k/48*Math.PI*2,xx=Math.cos(a),zz=Math.sin(a);path.push([x+Math.sign(xx)*Math.abs(xx)**.23*ww,y,z+Math.sign(zz)*Math.abs(zz)**.23*dd]);}put('seam',CM.sweep(path,.0015,5,true));}
            }
        }
        if(r.form==='bed'){
            feet(H*.15+.008);box('wood',[0,H*.26,0],[W,H*.22,D],.015);box('wood',[0,H*.60,-D*.47],[W+.04,H*.8*r.backHeight,.07],.015);
            pad([0,H*(.32+.11*r.padding),0],[W*.97,H*.22*r.padding,D*.94],.065);pad([0,H*(.34+.22*r.padding),D*.11],[W*.99,H*.09,D*.72],.035);
            for(const s of [-1,1])pad([s*W*.24,H*(.39+.22*r.padding),-D*.30],[W*.43,H*.15,D*.22],.06);
            if(r.details)for(let j=0;j<8;j++)bar('seam',[-W*.46,H*(.387+.22*r.padding),D*(.01+j*.043)],[W*.46,H*(.387+.22*r.padding),D*(.01+j*.043)],.0013);
        }
        if(['cabinet','bookshelf'].includes(r.form)){
            feet(.06);for(const s of [-1,1])box('wood',[s*(W/2-.018),H/2+.03,0],[.036,H-.06,D],.005);
            box('wood',[0,H/2,-D/2+.012],[W-.04,H-.10,.025],.003);
            for(const y of [.08,H-.025])box('wood',[0,y,0],[W,.04,D],.006);
            if(r.form==='cabinet')for(let j=0;j<r.sections;j++){
                const w=W*.96/r.sections,x=(j-(r.sections-1)/2)*W*.96/r.sections,prefix='Door '+(j+1);
                rig(prefix,'Door'+(j+1),[x-w*.46,H*.51,D/2+.018],()=>{
                    box('paint',[x,H*.51,D/2+.005],[w-.006,H*.85,.025],.006);
                    bar('metal',[x+w*.32,H*.45,D/2+.034],[x+w*.32,H*.61,D/2+.034],.006);
                });
                anim({name:'Open',type:'pose',trigger:'action',part:prefix,period:28,stay:true,keys:[{at:0,rotate:[0,0,0]},{at:1,rotate:[0,-100,0],ease:'out'}]});
                anim({name:'Close',type:'pose',trigger:'action',part:prefix,period:26,stay:true,keys:[{at:0,rotate:[0,-100,0]},{at:1,rotate:[0,0,0],ease:'in'}]});
            }
            else for(let j=0;j<r.shelves;j++){
                const y=H*(.10+j*.85/r.shelves);box('wood',[0,y,0],[W-.05,.028,D-.012],.003);
                if(r.details)for(let k=0;k<Math.round(7*r.bookFill);k++){const x=-W*.39+k*W*.12,bh=H/r.shelves*(.50+.12*Math.sin(k*2+j)**2);box(k%3===0?'accent':k%3===1?'frame':'fabric',[x,y+bh/2+.015,-D*.03],[W*.09,bh,D*.62],.002);}
            }
        }
        if(r.form==='fridge'&&!sci){
            feet(.045);box('paint',[0,H/2,0],[W,H-.025,D],.018);
            for(const [low,high,prefix,boneName]of [[.055,.69,'Door bottom','DoorBottom'],[.70,.985,'Door top','DoorTop']]){
                const y=H*(low+high)/2,h=H*(high-low);
                rig(prefix,boneName,[-W*.47,y,D/2+.023],()=>{
                    box('dark',[0,y,D/2+.003],[W*.96,h,.015],.004);box('paint',[0,y,D/2+.023],[W*.94,h-.012,.04],.014);
                    bar('metal',[W*.34,y-h*.24,D/2+.066],[W*.34,y+h*.24,D/2+.066],.009);
                    if(r.details&&prefix==='Door top')box('trim',[W*.25,H*.83,D/2+.045],[W*.22,.018,.003],.002);
                });
                anim({name:'Open',type:'pose',trigger:'action',part:prefix,period:32,stay:true,keys:[{at:0,rotate:[0,0,0]},{at:1,rotate:[0,-100,0],ease:'out'}]});
                anim({name:'Close',type:'pose',trigger:'action',part:prefix,period:28,stay:true,keys:[{at:0,rotate:[0,-100,0]},{at:1,rotate:[0,0,0],ease:'in'}]});
            }vent(0,H*.10,-D/2-.003,W*.75,H*.12);
        }
        if(r.form==='microwave'&&!sci){
            feet(.02);box('paint',[0,H/2,0],[W,H-.02,D],.011);
            rig('Door','Door',[-W*.46,H*.51,D/2+.012],()=>{
                frame('trim',[-W*.08,H*.51,D/2+.006],[1,0,0],[0,1,0],W*.76,H*.79,.018,.018);
                box('glass',[-W*.08,H*.51,D/2+.025],[W*.65,H*.64,.004],.004);
                bar('metal',[W*.24,H*.27,D/2+.044],[W*.24,H*.76,D/2+.044],.006);
            });
            anim({name:'Open',type:'pose',trigger:'action',part:'Door',period:26,stay:true,keys:[{at:0,rotate:[0,0,0]},{at:1,rotate:[0,-100,0],ease:'out'}]});
            anim({name:'Close',type:'pose',trigger:'action',part:'Door',period:24,stay:true,keys:[{at:0,rotate:[0,-100,0]},{at:1,rotate:[0,0,0],ease:'in'}]});
            screen([W*.405,H*.70,D/2+.006],[1,0,0],[0,1,0],W*.15,H*.24);
            for(let j=0;j<3;j++)for(let k=0;k<2;k++)box('trim',[W*(.365+k*.065),H*(.27+j*.105),D/2+.014],[W*.043,H*.055,.009],.002);
            vent(0,H*.59,-D/2-.002,W*.70,H*.45);
        }
        if(r.form==='tv'&&!sci){
            const sy=H*.62,sh=H*.69;box('trim',[0,sy,-.025],[W,sh,.065],.014);screen([0,sy,.013],[1,0,0],[0,1,0],W*.97,sh*.94);
            for(const s of [-1,1]){bar('metal',[s*W*.30,.018,D*.30],[s*W*.25,H*.28,0],.014);bar('metal',[s*W*.30,.018,D*.30],[s*W*.19,.018,-D*.30],.012);}vent(0,sy,-.061,W*.76,sh*.22);
        }
        if(r.form==='computer'&&!sci){
            const x=-W*.17,cy=H*.66,mw=W*.63,mh=H*.61;
            box('trim',[x,cy,-D*.13],[mw,mh,.045],.012);screen([x,cy,-D*.13+.025],[1,0,0],[0,1,0],mw*.96,mh*.94);
            box('trim',[x,(.029+cy-mh/2+.04)/2,-D*.16],[.055,cy-mh/2+.04-.029,.05],.008);box('trim',[x,.018,-D*.13],[mw*.45,.036,D*.37],.01);
            box('paint',[W*.35,H*.45,-D*.10],[W*.24,H*.88,D*.68],.013);vent(W*.35,H*.42,D*.245,W*.17,H*.42);
            box('accent',[W*.35,H*.75,D*.251],[.012,.012,.004],.003);
            box('trim',[-W*.16,.018,D*.32],[W*.59,.036,D*.27],.008);
            if(r.details)textures['furniture-key-legends.png']=Keycaps.build(CM.frame([-W*.16,.034,D*.32],[1,0,0],[0,0,-1]),W*.57,D*.24,r.keyRows,put,.012);
            put('trim',cushion([W*.20,.0275,D*.35],[.058,.055,.095],.025));
        }
        if(r.form==='console'&&!sci){
            const angle=r.deckAngle*Math.PI/180,reach=Math.min(D*.65,H*.65),origin=[0,H*.62,D*.09],v=[0,Math.sin(angle),-Math.cos(angle)],normal=[0,Math.cos(angle),Math.sin(angle)],
                rear=origin[2]-reach*.5*Math.cos(angle),top=origin[1]+reach*.5*Math.sin(angle),front=D*.34,frontY=origin[1]-(front-origin[2])*Math.tan(angle)-.003;
            // The cabinet's top is the underside of this very deck. Feet use
            // the cabinet footprint, and terminate inside its lower sill.
            const side=CM.frame([W*.44,0,0],[0,0,1],[0,1,0]);
            put('paint',CM.slab([-D*.42,H*.06,front,H*.06,front,Math.max(H*.12,frontY),rear,top-.003,-D*.42,top-.003],side,W*.88,.012,true));
            box('trim',[0,H*.065,-D*.04],[W*.90,H*.045,D*.80],.012);
            if(r.baseStyle==='plinth')box('trim',[0,H*.035,-D*.04],[W*.82,H*.07,D*.72],.01);
            else for(const sx of [-1,1])for(const z of [-D*.31,D*.24])box('trim',[sx*W*.34,H*.04,z],[Math.min(.075,W*.10),H*.08,Math.min(.075,D*.15)],.005);
            const F=frame('trim',origin,[1,0,0],v,W,reach,.022,.03);
            put('dark',CM.slab(CM.rect(0,0,W-.045,reach-.045),F,.032,.004,true));
            if(r.details)textures['furniture-key-legends.png']=Keycaps.build({...F,o:add(F.o,scale(normal,.031))},W*.74,reach*.48,r.keyRows,put,.009);
            if(r.details)for(let j=0;j<r.hardware;j++)put('accent',CM.revolveOn({...F,o:add(F.o,scale(normal,.032))},(j-(r.hardware-1)/2)*W*.10,reach*.37,[[.012,0],[.012,.009],[.010,.012],[0,.012]],12));
            const sw=W*.92/r.screens,sh=Math.min(H*.27,sw*.62),sy=Math.max(H*.92,top+sh*.58);
            for(let j=0;j<r.screens;j++){
                const x=(j-(r.screens-1)/2)*sw;
                box('trim',[x,(top+sy)/2,-D*.30],[Math.min(.055,sw*.2),sy-top+.025,.05],.006);
                box('trim',[x,sy,-D*.30],[sw*.96,sh,.055],.014);
                screen([x,sy,-D*.30+.031],[1,0,0],[0,1,0],sw*.90,sh*.91);
            }
            vent(0,H*.30,front+.015,W*.65,H*.16);
            if(r.details){box('trim',[0,H*.27,front+.007],[W*.82,H*.35,.009],.008);for(const x of [-W*.37,W*.37])bolt([x,H*.40,front+.015]);}
        }
        if(r.form==='wallPanel'&&!sci){
            box('trim',[0,H/2,0],[W,H,D],.025);box('paint',[0,H/2,D*.51],[W*.91,H*.94,.018],.018);
            screen([-W*.12,H*.66,D*.60],[1,0,0],[0,1,0],W*.56,H*.43);
            for(let j=0;j<4;j++){box('trim',[W*.32,H*(.50+j*.10),D*.61],[W*.12,.025,.012],.004);box('accent',[W*.32,H*(.50+j*.10),D*.68],[W*.08,.008,.003],.002);}
            vent(-W*.03,H*.24,D*.61,W*.68,H*.16);
            for(const s of [-1,1])for(const y of [H*.05,H*.95])bolt([s*W*.43,y,D*.64]);
        }
        if(r.form==='serverRack'&&!sci){
            feet(.05);box('trim',[0,H/2,0],[W,H-.02,D],.016);
            for(let j=0;j<7;j++){const y=H*(.13+j*.12);box('paint',[0,y,D/2+.004],[W*.86,H*.10,.035],.007);vent(-W*.08,y,D/2+.025,W*.51,H*.075);for(let k=0;k<3;k++)box(k===0?'accent':'keys',[W*.32,y+(k-1)*.012,D/2+.025],[.008,.006,.004],.001);}
            for(const s of [-1,1])bar('metal',[s*W*.45,H*.12,D/2+.055],[s*W*.45,H*.88,D/2+.055],.009);
        }
        if(['sofa','armchair'].includes(r.form)&&r.style==='rustic'){
            box('wood',[0,H*.24,D*.45],[W*.92,H*.07,.035],.008);
            for(const sign of [-1,1])box('wood',[sign*W*.45,H*.24,0],[.035,H*.07,D*.88],.008);
        }
        if(['sofa','armchair','bed'].includes(r.form)&&r.style==='scifi')box('accent',[0,H*.22,D*.49],[W*.80,.012,.006],.003);
        Expansion.build({r,W,H,D,box,bar,pad,put,bolt,screen,groups,rig,anim,effect});
        }
        let motion=null;
        if(crafted){
            const keycaps=(F,w,d,capHeight)=>{textures['furniture-key-legends.png']=Keycaps.build(F,w,d,r.keyRows,put,capHeight);};
            motion=Craft.build({r,W,H,D,box,bar,pad,put,bolt,screen,groups,keycaps,rig,anim,effect});
        }
        if(joined){Joinery.build({r,W,H,D,put,box,bar,pad,feet,rig,anim,effect});}
        Joinery.details({r,W,H,D,put,box,bar,pad,rig,anim});
        const construction=joined?['joinery-'+r.form]:crafted?['crafted-'+r.form]:Construction.assemble({recipe:r,r,W,H,D,box,bar,pad,put,bolt,rig});
        if(!construction.length&&Expansion.IDS.has(r.form))construction.push('expansion-'+r.form);
        const key=JSON.stringify([r.color,r.frame,r.trim,r.accent]);
        if(cache.surfaceKey!==key){
            const weave=CP.atlas(128,128),wood=CP.atlas(256,256),timber=CP.rgb(r.frame),grainNoise=Paint.fractal(71,8,4),fiberNoise=Paint.noise(72,128);
            // Periodic grain and weave tile without atlas gutters. Restrained
            // contrast keeps fine fibers from reading as painted plank stripes.
            CP.fill(wood,{x:0,y:0,w:256,h:256},(s,t,out)=>{
                const bend=.010*Math.sin(t*Math.PI*2)+.006*Math.sin(t*Math.PI*4),grain=grainNoise((s+bend)*2,t*.17),fiber=fiberNoise((s+bend)*2,t*.10);
                const value=.87+.14*grain+.035*(fiber-.5);
                for(let k=0;k<3;k++)out[k]=timber[k]*value;
            });
            const base=CP.rgb(r.color);CP.fill(weave,{x:0,y:0,w:128,h:128},(s,t,out)=>{const v=.96+.018*Math.sin(s*Math.PI*64)*Math.cos(t*Math.PI*64);for(let k=0;k<3;k++)out[k]=base[k]*v;});
            const normal=new Uint8Array(128*128*4);for(let y=0;y<128;y++)for(let x=0;x<128;x++){const n=norm([.12*Math.sin(x*Math.PI/2),.12*Math.sin(y*Math.PI/2),1]);normal.set(n.map(v=>Math.round(128+v*127)).concat(255),(y*128+x)*4);}
            cache.surfaces={'furniture-wood.png':{...wood,name:'furniture-wood.png',repeat:true},'furniture-fabric.png':{...weave,name:'furniture-fabric.png',repeat:true},'furniture-fabric-normal.png':{width:128,height:128,data:normal,name:'furniture-fabric-normal.png',repeat:true}};cache.surfaceKey=key;
        }
        if([...groups.keys()].some(k=>k==='screen'||k.endsWith('\0screen'))){
            const live=r.animateScreen&&r.screenStyle!=='landscape'&&liveScreens.length>0;
            const screenKey=JSON.stringify([r.screenStyle,r.screen,r.screenText,live,r.screenReadout]);
            if(cache.screenKey!==screenKey){cache.screenPicture=screenPicture(r.screenStyle,r.screen,r.screenText,live,r.screenReadout);cache.screenKey=screenKey;}
            cache.surfaces['furniture-screen.png']=cache.screenPicture;
        }
        const parts=[],materials={ceramic:{color:r.color,roughness:.23,metalness:0},seatShell:{color:'#e8e7df',roughness:.35,metalness:0},fluid:{color:'#b0d8db',roughness:.20,metalness:0},tube:{color:'#b5c8cf',roughness:.35,metalness:0},legends:{texture:'furniture-key-legends.png',cutout:true,alphaCutoff:.5,roughness:.82},wood:{texture:'furniture-wood.png',roughness:.67},fabric:{kind:'cloth',texture:'furniture-fabric.png',normalTexture:'furniture-fabric-normal.png',normalScale:.25,roughness:.94},seam:{color:r.color,roughness:.96},metal:{color:'#8d969e',roughness:.32,metalness:.75},trim:{color:r.trim,roughness:.52,metalness:.18},dark:{color:'#090f15',roughness:.78},paint:{color:r.color,roughness:.40,metalness:.23},frame:{texture:'furniture-wood.png',roughness:r.roughness},glass:{color:'#102129',roughness:.16,metalness:.18},keys:{color:'#343e46',roughness:.72},screen:{texture:'furniture-screen.png',emissive:'#ffffff',emissiveTexture:'furniture-screen.png',emissiveIntensity:r.screen?.45:0,roughness:.35},accent:{color:r.accent,roughness:.48,emissive:r.style==='scifi'?r.accent:null,emissiveIntensity:.25},light:{color:r.accent,roughness:.3,emissive:r.accent,emissiveIntensity:1.6},iron:{color:'#2f2b29',roughness:.6,metalness:.6}};
        Object.assign(materials,{pages:{color:'#e2d8bd',roughness:.95},bookRed:{color:'#854e46',roughness:.76},bookBlue:{color:'#3d596c',roughness:.76},bookGreen:{color:'#596345',roughness:.80},bookTan:{color:'#aa8250',roughness:.80},bookDark:{color:'#393836',roughness:.75},bookGold:{color:'#c0a064',roughness:.62,metalness:.18},bookGroove:{color:'#ad9e7d',roughness:1},shade:{color:r.color,roughness:.93,metalness:0,doubleSided:true},bulb:{color:r.accent,roughness:.25,emissive:r.accent,emissiveIntensity:1.2}});
        materials.water={color:'#77b9c8',roughness:.10,metalness:0,opacity:.38,doubleSided:true};
        materials.bowlInterior={color:r.shellFinish==='chrome'?'#d3e0e6':r.color,roughness:.28,metalness:r.shellFinish==='chrome'?.45:0};
        materials.drainInterior={color:'#455d65',roughness:.48,metalness:.12};
        materials.clearGlass={color:'#acdce5',roughness:.16,metalness:.05,opacity:.32,doubleSided:true};
        materials.cryoFrost={color:'#b6e8ed',roughness:.40,opacity:.57,doubleSided:true};
        materials.hologram={color:r.accent,emissive:r.accent,emissiveIntensity:.75,roughness:.35,opacity:.48,doubleSided:true};
        materials.sparks={color:'#fff2a1',emissive:'#ffc752',emissiveIntensity:3,roughness:.2};
        // Style finishes: sci-fi shells read as satin composite and polished alloy, rustic hardware as blackened iron.
        if(r.style==='scifi'){materials.metal={color:'#c3ccd4',roughness:.18,metalness:.9};materials.trim.metalness=.55;}
        if(r.style==='rustic')materials.metal={color:'#3a3431',roughness:.55,metalness:.65};
        // A basin's walls face in: its own part, as a toilet's bowl, and the same metal as the sink it is pressed from.
        materials.sinkInterior={...materials.metal};
        if(r.frameMaterial!=='wood')materials.frame=materials.wood={color:r.frame,roughness:r.roughness,metalness:r.frameMaterial==='metal'?.7:.12};
        materials.wood.roughness=r.roughness;materials.fabric.roughness=.75+r.roughness*.25;materials.paint.roughness=r.roughness;materials.paint.metalness=r.style==='scifi'?.45:r.style==='rustic'?0:.23;materials.trim.roughness=r.style==='scifi'?Math.max(.22,r.roughness-.2):Math.min(.95,r.roughness+.10);if(r.style==='scifi'&&r.frameMaterial!=='metal'){materials.frame=materials.wood={color:r.frame,roughness:Math.max(.25,r.roughness-.15),metalness:.12};}
        if(r.shellFinish==='chrome'){
            materials.ceramic={color:r.color,roughness:r.roughness,metalness:1};
            materials.seatShell={color:r.color,roughness:r.roughness,metalness:1};
            materials.paint={color:r.color,roughness:r.roughness,metalness:1};
            materials.metal={color:r.frame,roughness:Math.max(.06,r.roughness*.7),metalness:1};
        }
        const bones=motion?.bones||[{name:'Prop',head:[0,0,0],parent:-1}],clips=[];
        for(const entry of riggedParts){entry.boneIndex=bones.length;bones.push({name:entry.boneName,head:entry.pivot.slice(),parent:0});}
        const rigByPrefix=new Map(riggedParts.map(e=>[e.prefix,e]));
        const partRig=new Map();
        for(const [rawKey,meshes]of groups){
            const sep=rawKey.indexOf('\0'),rigPrefix=sep>=0?rawKey.slice(0,sep):null,kind=sep>=0?rawKey.slice(sep+1):rawKey,rigEntry=rigPrefix?rigByPrefix.get(rigPrefix):null;
            const m=CM.merge(meshes),material=materials[kind]||(kind.endsWith('Cable')?materials.tube:kind.startsWith('robot')?{...materials.metal,color:kind.endsWith('Tool')?'#acb6bf':'#b78036',roughness:.38}:materials.metal),density=kind==='fabric'?7:['wood','frame'].includes(kind)?1.8:1;
            if(['wood','frame','fabric','paint','metal','trim'].includes(kind))CM.mapUv(m,(_,__,v)=>{const n=Array.from(m.normals.subarray(v*3,v*3+3),Math.abs),axis=n.indexOf(Math.max(...n)),A=axis===0?[2,1]:axis===1?[0,2]:[0,1];return A.map(k=>m.positions[v*3+k]*density);});
            CM.skin(m,rigEntry?rigEntry.boneIndex:(motion?.roles?.[kind]||0));
            const cable=motion?.cables?.[kind];if(cable)for(let v=0;v<m.positions.length/3;v++){const p=Array.from(m.positions.subarray(v*3,v*3+3));let best=null;for(let j=0;j<2;j++){const a=motion.bones[cable[j]].head,b=motion.bones[cable[j+1]].head,d=b.map((x,k)=>x-a[k]),len=d.reduce((s,x)=>s+x*x,0),q=Math.max(0,Math.min(1,d.reduce((s,x,k)=>s+x*(p[k]-a[k]),0)/len)),dist=Math.hypot(...p.map((x,k)=>x-a[k]-d[k]*q));if(!best||dist<best.dist)best={j,q,dist};}const t=Math.max(0,Math.min(1,(best.q-.60)/.40)),blend=t*t*(3-2*t);m.joints.set([cable[best.j],cable[best.j+1],0,0],v*4);m.weights.set([1-blend,blend,0,0],v*4);}
            const partName=rigPrefix?rigPrefix+' '+kind:BY_ID.get(r.form)[1]+' '+kind;
            if(rigEntry)partRig.set(partName,rigEntry);
            parts.push({...m,...material,name:partName,metalness:material.metalness??0});
            for(const name of [material.texture,material.normalTexture,material.emissiveTexture])if(name&&cache.surfaces[name])textures[name]=cache.surfaces[name];
        }
        if(r.upholsteryMaterial==='leather')for(const p of parts)if(p.name.endsWith(' fabric')){p.color=r.color;p.roughness=.44;delete p.texture;delete p.normalTexture;}
        Surface.apply(parts,textures,p=>p.name.endsWith(' fabric')?r.upholsteryMaterial:p.name.endsWith(' wood')||p.name.endsWith(' frame')?(r.frameMaterial==='wood'?'wood':'metal'):/ (paint|metal|trim)$/.test(p.name)?'metal':null);
        if(r.shellFinish==='chrome')for(const p of parts)if(/ (paint|metal)$/.test(p.name))p.normalScale=.035;
        let low=Infinity,high=-Infinity;for(const p of parts)for(let i=1;i<p.positions.length;i+=3){low=Math.min(low,p.positions[i]);high=Math.max(high,p.positions[i]);}for(const p of parts)for(let i=1;i<p.positions.length;i+=3)p.positions[i]-=low;
        const modelHeight=Math.max(.1,high-low);
        if(motion?.bones){for(const b of bones)b.head[1]-=low;const times=Float32Array.from({length:121},(_,i)=>i/30);
            const tracks=bones.slice(1).map((b,i)=>({bone:i+1,path:'rotation',times,values:Float32Array.from(Array.from(times).flatMap(t=>{const a=b.name==='sparks'?t*Math.PI*2:Math.sin(t*Math.PI/2+(i%3)*.6)*.10*(i<3?1:-1);return b.name==='sparks'?[0,Math.sin(a/2),0,Math.cos(a/2)]:[0,0,Math.sin(a/2),Math.cos(a/2)];}))}));
            clips.push({id:'fabricate',name:'Fabrication cycle',times,tracks});}
        else if(riggedParts.length){for(const b of bones)if(b.parent>=0)b.head[1]-=low;}
        const round4=v=>Math.round(v*1e4)/1e4;
        const sidecarExtra={};
        if(partRig.size){
            const pivots={};
            for(const [partName,entry]of partRig)pivots[partName]=[round4(entry.pivot[0]),round4(entry.pivot[1]-low),round4(entry.pivot[2])];
            sidecarExtra.pivots=pivots;
        }
        if(sidecarAnims.length){
            const moveScale=3/modelHeight;
            sidecarExtra.animations=sidecarAnims.map(rule=>{
                if(!rule.moveMeters)return rule;
                const {moveMeters,...rest}=rule;
                return {...rest,keys:rest.keys.map(k=>k.move?{...k,move:k.move.map((v,i)=>round4(v*moveMeters[i]*moveScale))}:k)};
            });
        }
        if(sidecarEffects.length){
            sidecarExtra.effects=sidecarEffects.map(eff=>eff.anchor?.offset?{...eff,anchor:{...eff.anchor,offset:[round4(eff.anchor.offset[0]),round4(eff.anchor.offset[1]-low),round4(eff.anchor.offset[2])]}}:eff);
        }
        const result={kind:'furniture',recipe:r,construction,parts,textures,triangles:parts.reduce((n,p)=>n+p.index.length/3,0),bones,clips,height:modelHeight,cloth:null,sidecarExtra:Object.keys(sidecarExtra).length?sidecarExtra:undefined};
        if(r.screen&&r.animateScreen&&r.screenStyle!=='landscape'){for(const m of liveScreens)for(let i=1;i<m.positions.length;i+=3)m.positions[i]-=low;DisplayMotion.attach(result,liveScreens,{color:r.accent,speed:r.displaySpeed});}return result;
    }
    function random(seed,recipe,scope='all'){
        const r=normalize(recipe),rand=Paint.random(seed),all=scope==='all';if(all||scope==='shape')for(const k of ['width','height','depth'])r[k]*=.85+rand()*.3;
        if(all||scope==='colors'){r.color=['#567a83','#a0886a','#536449','#9b5947','#b6bdc4'][Math.floor(rand()*5)];r.frame=['#765034','#49362b','#a48658'][Math.floor(rand()*3)];}
        if(all||scope==='details'){r.details=rand()>.2;r.style=STYLES[Math.floor(rand()*STYLES.length)][0];if(all){const look=styleLook(r.form,r.style);if(rand()<.6)Object.assign(r,look);else Object.assign(r,{trim:look.trim,accent:look.accent,frameMaterial:look.frameMaterial});}r.seats=1+Math.floor(rand()*5);r.screens=1+Math.floor(rand()*3);r.shelves=2+Math.floor(rand()*6);r.drawers=1+Math.floor(rand()*5);r.hardware=Math.floor(rand()*7);r.deckAngle=20+rand()*25;r.padding=.8+rand()*.5;r.frameMaterial=['wood','metal','painted'][Math.floor(rand()*3)];r.baseStyle=rand()>.6?'plinth':'feet';r.screenStyle=['status','radar','landscape'][Math.floor(rand()*3)];}return normalize(r);
    }
    const api={FORMS,STYLES,LOOKS,styleLook,normalize,fromPreset,build,random};root.RRFurnitureProp=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
    const Model=need('RRPropModel','./PropModel.js'),Catalog=need('RRPropCatalog','./PropCatalog.js');
    Model.register({id:'furniture',label:'Furniture',normalize,build,random,randomScopes:[['all','Everything'],['shape','Shape'],['colors','Colors'],['details','Details']]});
    Catalog.category({id:'interiors',label:'Furniture & Interiors',order:50});
    for(const [id,label,order]of [['furniture','Furniture',50],['appliances','Appliances',51],['electronics','Electronics',52],['medical','Medical',52],['scifi-interiors','Sci-fi interiors',53]])Catalog.category({id,label:id==='scifi-interiors'?'Panels & Fixtures':label,order,parent:'interiors'});
    const icons={chair:'chair',armchair:'sofa',sofa:'sofa',bench:'table',table:'table',desk:'table',bed:'bed',cabinet:'cabinet',bookshelf:'cabinet',fridge:'appliance',microwave:'appliance',tv:'screen',computer:'screen',wallPanel:'console',console:'console',serverRack:'server'};
    for(const f of FORMS)Catalog.add({id:'furniture-'+f[0],label:f[1],kind:'furniture',genre:f[6]|| (f[2]==='scifi-interiors'?'scifi':['throne','tavernTable'].includes(f[0])?'fantasy':'modern'),category:['console','serverRack'].includes(f[0])?'electronics':f[2],icon:icons[f[0]]||(f[2]==='appliances'?'appliance':f[2]==='electronics'?'screen':'chair'),keywords:f[0]+' furniture room interior '+(['medBed','ivStand','patientMonitor','medTrolley','surgicalLamp','scanner','medStation','cryoPod'].includes(f[0])?'medical hospital clinic treatment ':'')+(f[0]==='sofa'?'couch lounge':f[0]==='fridge'?'fridge kitchen':f[0]==='tv'?'TV screen display':f[0]==='console'?'scifi terminal control panel':f[0]==='cryoPod'?'cryogenic stasis chamber':f[0]==='floorLamp'?'floor lamp standing light lighting shade':f[0]==='officeChair'?'executive ergonomic office chair':''),start:()=>fromPreset(f[0]),matches:r=>r.form===f[0]});
    Catalog.ui('furniture',{placeholder:'Furniture',tabs:[['shape','Shape'],['look','Look'],['details','Details']],panel(tab){
        if(tab==='shape')return this._section('Dimensions')+['width','height','depth'].map(k=>this._slider({path:k,label:k[0].toUpperCase()+k.slice(1),range:k==='height'?[.2,3]:k==='width'?[.25,4]:[.08,2.5],step:.01,format:'m'})).join('');
        if(tab==='look')return this._select('style','Style',STYLES)+(['smartToilet','toilet','bath','sink'].includes(this.recipe.form)?this._select('shellFinish','Shell finish',[['standard','Standard'],['chrome','Chrome']]):'')+this._select('frameMaterial','Frame material',[['wood','Wood'],['metal','Metal'],['painted','Painted']])+this._color('color','Color')+this._color('frame','Frame')+this._color('trim','Trim')+this._color('accent','Accent¦color')+this._slider({path:'roughness',label:'Roughness',range:[this.recipe.shellFinish==='chrome'?.06:.2,.95]})+this._slider({path:'roundness',label:'Edge rounding',range:[.4,1.6]});
        const f=this.recipe.form,slider=(path,label,range,step=.01,format)=>this._slider({path,label,range,step,format});
        let out=this._check('details','Details');if(f==='holoTable')out+=this._check('hologram','Holographic display');
        if(['sofa','armchair','bed','bench','chair','stool','officeChair','medBed'].includes(f)&&!(f==='chair'&&this.recipe.style==='rustic'))out+=slider('padding','Cushion thickness',[.65,1.5])+this._select('upholstery','Upholstery',[['plain','Plain'],['tufted','Tufted'],['channel','Channel stitched']]);
        if(['sofa','armchair','bed','bench','chair','stool','officeChair','medBed'].includes(f))out+=this._select('upholsteryMaterial','Cushion material',[['fabric','Fabric'],['leather','Leather']]);
        if(['sofa','armchair','bed'].includes(f))out+=slider('backHeight','Back height',[.65,1.2]);
        if(f==='medBed')out+=slider('recline','Backrest recline',[0,75],1,'deg');
        if(f==='sofa')out+=slider('seats','Seat cushions',[1,5],1,'int');
        if(['sofa','armchair'].includes(f))out+=slider('armSize','Arm width',[.65,1.4]);
        if(f==='bookshelf')out+=slider('shelves','Shelves',[2,7],1,'int')+(this.recipe.details?slider('bookFill','Book fill',[0,1]):'');
        if(f==='cabinet')out+=slider('sections','Doors',[1,4],1,'int');
        if(f==='desk')out+=slider('drawers','Drawers',[1,5],1,'int');
        if(['sofa','armchair','bed','cabinet','bookshelf','fridge','console','serverRack'].includes(f))out+=this._select('baseStyle','Base',[['feet','Feet'],['plinth','Plinth']]);
        if(f==='console')out+=slider('deckAngle','Keyboard angle',[15,50],1,'deg')+slider('screens','Screens',[1,3],1,'int')+(this.recipe.details?slider('hardware','Control knobs',[0,6],1,'int'):'');
        if(this.recipe.details&&['computer','console'].includes(f))out+=slider('keyRows','Keyboard rows',[3,6],1,'int');
        if(['tv','computer','console','wallPanel','microwave','patientMonitor','medStation','medBed','smartToilet','fabricator','holoTable','scanner','cryoPod'].includes(f))out+=this._check('screen','Screen')+(this.recipe.screen?(this.recipe.screenStyle==='landscape'?'':this._check('animateScreen','Animated display')+(this.recipe.animateScreen?slider('displaySpeed','Display speed',[.25,3]):''))+this._select('screenStyle','Screen design',[['status','Status display'],['radar','Radar'],['landscape','Landscape'],['vitals','Vital signs']])+`<label class="rr-c3d-row"><span class="rr-c3d-label">${this._t('Screen text')}</span><input type="text" class="rr-input rr-prop-text" data-path="screenText" maxlength="32" value="${this.recipe.screenText.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;')}" spellcheck="false"></label>`:'');
        if(this.recipe.screen&&['computer','console','wallPanel','patientMonitor','medStation','medBed','smartToilet','fabricator','holoTable','scanner','cryoPod'].includes(f))out+=`<label class="rr-c3d-row"><span class="rr-c3d-label">${this._t('Display readout')}</span><input class="rr-input rr-prop-text" data-path="screenReadout" maxlength="64" value="${this.recipe.screenReadout.replace(/&/g,'&amp;').replace(/"/g,'&quot;')}"></label>`;return out;
    },
    /** Picking a style also sets that style's finish; each color stays editable afterwards. */
    choose(path,value){if(path!=='style')return false;this._set('style',value);for(const [k,v] of Object.entries(styleLook(this.recipe.form,value)))this._set(k,v);this._commit();this._renderPanel();this._queueRebuild();return true;},
    reset:r=>fromPreset(r.form),moves:()=>false});
})(typeof window!=='undefined'?window:globalThis);
