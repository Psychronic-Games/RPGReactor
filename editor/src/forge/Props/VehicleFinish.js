/** Vehicle coatings, physical surface maps and surface-clipped printed artwork.
 * All data is generated locally and exports through ordinary glTF materials. */
(function(root){
    'use strict';
    const need=(n,f)=>root[n]||(typeof require==='function'?require(f):null),CM=need('RRContainerMesh','./ContainerMesh.js'),Paint=need('RRPropPaint','./PropPaint.js'),CP=need('RRContainerPaint','./ContainerPaint.js'),Typeface=need('RRVehicleTypeface','./VehicleTypeface.js'),Panels=need('RRVehiclePanels','./VehiclePanels.js'),Design=need('RRFlagDesign','./FlagDesign.js');
    const {add,sub,scale,dot,norm,cross}=CM.vec,clamp=v=>Math.max(0,Math.min(1,v)),mix=(a,b,t)=>a+(b-a)*t,fract=v=>v-Math.floor(v),mapsCache=new Map();
    const hash=(x,y,z=0)=>fract(Math.sin(x*127.1+y*311.7+z*74.7)*43758.5453),linear=c=>c<=.04045?c/12.92:((c+.055)/1.055)**2.4;
    const LIN_BYTE=Float32Array.from({length:256},(_,b)=>linear(b/255));
    const SRGB_N=4095,SRGB_LUT=Uint8Array.from({length:SRGB_N+1},(_,i)=>{const v=i/SRGB_N;return Math.round(255*(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055));});
    const sRGBFast=v=>v<=0?0:v>=1?255:SRGB_LUT[(v*SRGB_N+.5)|0];
    const rgb=h=>Paint.hex(h).map(v=>v/255),lin=h=>rgb(h).map(linear);
    function maps(role){
        if(mapsCache.has(role))return mapsCache.get(role);
        const size=['enamel','powder','brushed','composite','metal'].includes(role)?512:256,n=size*size,albedo=new Uint8Array(n*4),normal=new Uint8Array(n*4),surface=new Uint8Array(n*4);
        const fields=new Float32Array(n),rough=new Float32Array(n),tone=new Float32Array(n);
        for(let y=0;y<size;y++)for(let x=0;x<size;x++){
            const i=y*size+x,u=x/size,v=y/size,a=hash(x,y),coarse=hash(Math.floor(x/4),Math.floor(y/4)),brush=Math.sin(y*Math.PI/2)+.4*Math.sin(y*Math.PI/8),weave=Math.floor(x/12)%4<2?1:0,other=Math.floor(y/12)%4<2?1:0;
            let h=(a-.5)*.035,t=.99,r=.92;
            if(role==='enamel'){h=(a-.5)*.09+(coarse-.5)*.05;r=.78+.20*coarse;t=.97+.03*a;}
            if(role==='powder'){h=(a-.5)*.30+(coarse-.5)*.12;r=.84+.15*a;t=.94+.05*coarse;}
            if(role==='brushed'||role==='metal'){h=brush*.14+(a-.5)*.08;r=.56+.30*hash(0,y);t=.86+.10*hash(0,y)+.03*a;}
            if(role==='composite'){const warp=(weave===other),fiber=warp?Math.sin(x*Math.PI/3):Math.sin(y*Math.PI/3),d=warp?fract(x/24):fract(y/24);h=(warp?.13:-.13)+Math.sin(d*Math.PI)*.14+fiber*.025;t=(warp?.62:.80)+.12*Math.sin(d*Math.PI)+fiber*.035;r=.66+.19*(1-Math.sin(d*Math.PI));}
            if(role==='rubber'){h=(a-.5)*.23;t=.80+.12*coarse;r=.90+.09*a;}
            if(role==='polymer'){h=(a-.5)*.17;t=.91+.06*coarse;r=.86+.12*a;}
            if(role==='fabric'){h=Math.sin(x*Math.PI/2)*Math.sin(y*Math.PI/2)*.20;t=.83+.10*Math.sin(x*Math.PI/2)*Math.sin(y*Math.PI/2);r=.90+.09*a;}
            // Sparse hairline scoring is part of the coating, at a millimeter
            // scale; larger wear is located on actual panel boundaries below.
            const score=hash(Math.floor(x/90),y)>.989&&fract(x/90)<.78;
            if(score&&role!=='fabric'){h-=.07;t*=.88;r=Math.min(1,r+.10);}
            fields[i]=h;rough[i]=r;tone[i]=t;
        }
        for(let y=0;y<size;y++)for(let x=0;x<size;x++){
            const at=(xx,yy)=>fields[((yy+size)%size)*size+(xx+size)%size],i=y*size+x,k=i*4,dx=(at(x+1,y)-at(x-1,y))*.60,dy=(at(x,y+1)-at(x,y-1))*.60,l=Math.hypot(dx,dy,1),t=Math.round(255*clamp(tone[i]));
            albedo.set([t,t,t,255],k);normal.set([Math.round(128-dx/l*127),Math.round(128-dy/l*127),Math.round(128+127/l),255],k);surface.set([255,Math.round(rough[i]*255),255,255],k);
        }
        const resource=(suffix,data)=>({name:'vehicle-'+role+'-'+suffix+'.png',width:size,height:size,data,repeat:true}),out={albedo:resource('albedo',albedo),normal:resource('normal',normal),surface:resource('surface',surface)};
        mapsCache.set(role,out);return out;
    }
    /** Average the micro finish over a baked texel's physical footprint.
     * Point-sampling a 2560 texel/m finish into a 180 texel/m atlas turned
     * submillimeter grain into large, aliased dents and stripes. */
    function filteredMaps(role,footprint){
        const m=maps(role),level=Math.max(0,Math.min(6,Math.ceil(Math.log2(Math.max(1,footprint)))));
        if(!m.levels)m.levels=[m];
        while(m.levels.length<=level){const previous=m.levels.at(-1),size=previous.albedo.width/2,next={};
            for(const key of ['albedo','normal','surface']){const source=previous[key],data=new Uint8Array(size*size*4);for(let y=0;y<size;y++)for(let x=0;x<size;x++)for(let c=0;c<4;c++){let sum=0;for(let dy=0;dy<2;dy++)for(let dx=0;dx<2;dx++)sum+=source.data[((y*2+dy)*source.width+x*2+dx)*4+c];data[(y*size+x)*4+c]=Math.round(sum/4);}next[key]={width:size,height:size,data};}m.levels.push(next);
        }
        return m.levels[level];
    }
    /** One projection per triangle. Split only vertices shared by different
     * projections; smoothly curved normals must not change UV axes mid-face. */
    function unwrap(p){
        const P=p.positions,Nn=p.normals,J=p.joints,W=p.weights,I=p.index;
        const outP=[],outN=Nn?[]:null,outJ=J?[]:null,outW=W?[]:null,uv=[],indices=[],seen=new Map(),charts=[];
        for(let k=0,len=I.length;k<len;k+=3){
            const i0=I[k],i1=I[k+1],i2=I[k+2],a0=i0*3,a1=i1*3,a2=i2*3;
            const e1x=P[a1]-P[a0],e1y=P[a1+1]-P[a0+1],e1z=P[a1+2]-P[a0+2];
            const e2x=P[a2]-P[a0],e2y=P[a2+1]-P[a0+1],e2z=P[a2+2]-P[a0+2];
            const fx=e1y*e2z-e1z*e2y,fy=e1z*e2x-e1x*e2z,fz=e1x*e2y-e1y*e2x;
            const ax=fx<0?-fx:fx,ay=fy<0?-fy:fy,az=fz<0?-fz:fz;
            const axis=ax>=ay?(ax>=az?0:2):(ay>=az?1:2);
            const fAxis=axis===0?fx:axis===1?fy:fz;
            const uAxis=axis===0?2:0,vAxis=axis===1?2:1;
            const chart=axis*2+(fAxis<0?0:1);
            for(let m=0;m<3;m++){
                const old=m===0?i0:m===1?i1:i2,key=old*6+chart;
                let id=seen.get(key);
                if(id===undefined){
                    id=uv.length>>>1;seen.set(key,id);charts.push(chart);
                    const o3=old*3;
                    outP.push(P[o3],P[o3+1],P[o3+2]);
                    if(outN)outN.push(Nn[o3],Nn[o3+1],Nn[o3+2]);
                    if(outJ){const o4=old*4;outJ.push(J[o4],J[o4+1],J[o4+2],J[o4+3]);}
                    if(outW){const o4=old*4;outW.push(W[o4],W[o4+1],W[o4+2],W[o4+3]);}
                    uv.push(P[o3+uAxis]*5,P[o3+vAxis]*5);
                }
                indices.push(id);
            }
        }
        p.positions=new p.positions.constructor(outP);
        if(outN)p.normals=new p.normals.constructor(outN);
        if(outJ)p.joints=new p.joints.constructor(outJ);
        if(outW)p.weights=new p.weights.constructor(outW);
        p.uvs=Float32Array.from(uv);p.index=Uint32Array.from(indices);p._surfaceCharts=Uint8Array.from(charts);
    }
    function bounds(p){const lo=[Infinity,Infinity,Infinity],hi=lo.map(()=>-Infinity);for(let i=0;i<p.positions.length;i++) {const k=i%3;lo[k]=Math.min(lo[k],p.positions[i]);hi[k]=Math.max(hi[k],p.positions[i]);}return{lo,hi,mid:lo.map((v,k)=>(v+hi[k])/2)};}
    function fittings(parts,r){
        if(!r.details)return;const steel=[],recesses=[],W=r.width,H=r.height,L=r.length,radius=Math.min(W,H,L)*.004;
        const attach=(p,F,x,y)=>{
            let best=null,depth=-Infinity;
            for(let k=0;k<p.index.length;k+=3){const ids=[p.index[k],p.index[k+1],p.index[k+2]],P=ids.map(i=>Array.from(p.positions.subarray(i*3,i*3+3))),N=ids.map(i=>Array.from(p.normals.subarray(i*3,i*3+3))),uv=P.map(p=>{const d=sub(p,F.o);return[dot(d,F.u),dot(d,F.v),dot(d,F.n)];}),[a,b,c]=uv,den=(b[1]-c[1])*(a[0]-c[0])+(c[0]-b[0])*(a[1]-c[1]);if(Math.abs(den)<1e-10)continue;
                const u=((b[1]-c[1])*(x-c[0])+(c[0]-b[0])*(y-c[1]))/den,v=((c[1]-a[1])*(x-c[0])+(a[0]-c[0])*(y-c[1]))/den,t=1-u-v;if(Math.min(u,v,t)<-.00001)continue;
                const n=norm([0,1,2].map(j=>N[0][j]*u+N[1][j]*v+N[2][j]*t)),d=a[2]*u+b[2]*v+c[2]*t;if(dot(n,F.n)<.28||Math.abs(d)>Math.max(W,H)*.25||d<depth)continue;
                depth=d;best={point:[0,1,2].map(j=>P[0][j]*u+P[1][j]*v+P[2][j]*t),n};
            }
            if(!best)return;const u=norm(sub(F.u,scale(best.n,dot(F.u,best.n)))),v=cross(best.n,u),frame=CM.frame(add(best.point,scale(best.n,.00025)),u,v),R=radius;
            steel.push(CM.revolveOn(frame,0,0,[[R*.76,0],[R*1.20,0],[R*1.20,R*.18],[R*.76,R*.18],[R*.76,0]],20));
            steel.push(CM.revolveOn(frame,0,0,[[0,R*.12],[R*.88,R*.12],[R*.88,R*.54],[R*.48,R*.54],[R*.48,R*.27],[0,R*.27]],12));
            recesses.push(CM.revolveOn(frame,0,0,[[0,R*.18],[R*.47,R*.18],[R*.47,R*.32],[0,R*.32]],6));
        };
        const panel=(name,axis,sign,corners=4)=>{const p=parts.find(p=>p.name===name);if(!p)return;const b=bounds(p),o=b.mid.slice();o[axis]=sign>0?b.hi[axis]:b.lo[axis];const F=CM.frame(o,axis===0?[0,0,-sign]:[1,0,0],axis===1?[0,0,-1]:[0,1,0]),a=axis===0?2:0,d=axis===1?2:1,w=(b.hi[a]-b.lo[a])*.34,h=(b.hi[d]-b.lo[d])*.31;
            for(const x of [-w,w])for(const y of corners===2?[h]:[-h,h])attach(p,F,x,y);
        };
        if(['rover','truck','sport'].includes(r.form))panel('Formed bonnet panel',1,1,r.form==='sport'?2:4);
        if(r.form==='rover')for(const s of [-1,1])panel('Replaceable armor',0,s);
        if(r.form==='motorcycle')for(const s of [-1,1])panel('Side fairings',0,s);
        if(['hover','shuttle'].includes(r.form)){for(const s of [-1,1])panel('Formed side equipment bays',0,s);panel('Rear hatch',2,-1);}
        if(r.form==='drone')panel('Battery cartridge',1,1);
        if(r.form==='walker')panel('Sloped chest plate',2,1);
        for(const [meshes,name,color,role]of [[steel,'Seated panel fasteners','#9ca5a8','metal'],[recesses,'Fastener hex sockets','#20272b','dark']])if(meshes.length){const p=CM.merge(meshes);CM.skin(p,0);parts.push({...p,name,color,surfaceRole:role,roughness:.38,metalness:role==='metal'?.80:0});}
    }
    function colorSurface(p,r){
        const own=lin(p.color),dirt=lin('#625345'),primer=lin('#5c6468'),bare=lin('#8d979b'),oxide=lin('#864421'),b=bounds(p);
        const lo0=b.lo[0],lo1=b.lo[1],lo2=b.lo[2],hi0=b.hi[0],hi1=b.hi[1],hi2=b.hi[2];
        const ex0=hi0-lo0>.025,ex1=hi1-lo1>.025,ex2=hi2-lo2>.025;
        const P=p.positions,N=p.normals,C=new Float32Array(P.length),nv=P.length/3,painted=['paint','secondary','armor','cargo'].includes(p.surfaceRole);
        const needCorner=painted&&r.wear>0;
        const welded=needCorner?new Map():null,vCorner=needCorner?new Float32Array(nv):null;
        const wKey=(x,y,z)=>((Math.round(x*1e4)+524288)*1048576+(Math.round(y*1e4)+524288))*1048576+(Math.round(z*1e4)+524288);
        if(needCorner){
            const vGroup=new Int32Array(nv),groups=new Float32Array(nv*4);
            let groupCount=0;
            for(let i=0;i<nv;i++){
                const i3=i*3,k=wKey(P[i3],P[i3+1],P[i3+2]);
                let gid=welded.get(k);
                if(gid===undefined){gid=groupCount++;welded.set(k,gid);}
                vGroup[i]=gid;
                const g4=gid*4;
                groups[g4]+=N[i3];groups[g4+1]+=N[i3+1];groups[g4+2]+=N[i3+2];groups[g4+3]++;
            }
            const gCorner=new Float32Array(groupCount);
            for(let g=0;g<groupCount;g++){
                const g4=g*4,gx=groups[g4],gy=groups[g4+1],gz=groups[g4+2];
                gCorner[g]=clamp((1-Math.sqrt(gx*gx+gy*gy+gz*gz)/groups[g4+3])*3);
            }
            for(let i=0;i<nv;i++)vCorner[i]=gCorner[vGroup[i]];
        }
        const invH55=1/(r.height*.55),wear=r.wear,grimeR=r.grime,corr=r.corrosion||0,seed=r.surfaceSeed,zoneFn=p.zone;
        const pr0=primer[0],pr1=primer[1],pr2=primer[2],ba0=bare[0],ba1=bare[1],ba2=bare[2];
        const ox0=oxide[0],ox1=oxide[1],ox2=oxide[2],di0=dirt[0]*.55,di1=dirt[1]*.55,di2=dirt[2]*.55;
        for(let i=0;i<nv;i++){
            const i3=i*3,x=P[i3],y=P[i3+1],z=P[i3+2];
            const nx=Math.abs(N[i3]),ny=Math.abs(N[i3+1]),nz=Math.abs(N[i3+2]);
            const axis=nx>=ny?(nx>=nz?0:2):(ny>=nz?1:2);
            let distance=Infinity;
            if(axis!==0&&ex0){const d=Math.min(x-lo0,hi0-x);if(d<distance)distance=d;}
            if(axis!==1&&ex1){const d=Math.min(y-lo1,hi1-y);if(d<distance)distance=d;}
            if(axis!==2&&ex2){const d=Math.min(z-lo2,hi2-z);if(d<distance)distance=d;}
            const edge=clamp(1-distance/.018);
            const corner=vCorner?vCorner[i]:0;
            const base=zoneFn?zoneFn(x,y,z)||own:own;
            const a=hash(Math.floor(x*170),Math.floor(y*170),Math.floor(z*170)+seed);
            const blotch=hash(Math.floor(x*13),Math.floor(y*13),Math.floor(z*13)+seed);
            const low=clamp(1-y*invH55);
            const grime=grimeR*(.08+low*.70+edge*.16)*(.45+.55*blotch);
            const scuff=painted?wear*Math.max(corner,edge*.65)*clamp((a-.40)*2):0;
            const rust=painted?corr*clamp((blotch-.37)*1.7+edge*.32):0;
            const dim=1-wear*.05*(.3+blotch),sc76=scuff*.76,ru75=rust*.75,gr62=grime*.62,oxS=.7+a*.5;
            let v0=base[0]*dim;v0=mix(v0,mix(pr0,ba0,a),sc76);v0=mix(v0,ox0*oxS,ru75);C[i3]=mix(v0,di0,gr62);
            let v1=base[1]*dim;v1=mix(v1,mix(pr1,ba1,a),sc76);v1=mix(v1,ox1*oxS,ru75);C[i3+1]=mix(v1,di1,gr62);
            let v2=base[2]*dim;v2=mix(v2,mix(pr2,ba2,a),sc76);v2=mix(v2,ox2*oxS,ru75);C[i3+2]=mix(v2,di2,gr62);
        }
        p.colors=C;
    }
    const coatingKey=r=>JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k])=>!['markings','livery','windowOpacity','seatColor','trim','glass','insignia'].includes(k))));
    function apply(parts,textures,r,cache={},options={}){
        const look=new Set(['paint','secondary','trim','accent','glass','roughness','finish','wear','grime','corrosion','surfaceSeed','livery','markings','windowOpacity','seatColor','insignia']),geometryKey=JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k])=>!look.has(k))));
        if(cache.vehicleGeometry?.key!==geometryKey)cache.vehicleGeometry={key:geometryKey,parts:new Map()};
        // A window, seat or marking edit can reuse the full coating even
        // while its input is being dragged; only changed paint needs rebaking.
        const sameCoating=cache.vehicleCoating?.key===coatingKey(r),size=sameCoating&&cache.vehicleCoating?.size===1024?1024:(options.textureSize||globalThis.RR_DEFAULT_PICTURES?.prop)===512?512:1024,coatingCached=sameCoating&&cache.vehicleCoating?.size===size;

        for(const p of parts){
            const material=p.surfaceRole;
            if(material==='glass'&&(/glass$|canopy|windscreen/i.test(p.name))&&r.interior)p.opacity=r.windowOpacity;
            if(['glass','flightGlass','light','red','glow'].includes(material))continue;
            const role=['paint','secondary','armor','cargo'].includes(material)?r.finish:material==='frame'?'powder':material==='metal'||material==='accent'?'metal':material==='seat'?'fabric':material==='rubber'?(/seat/i.test(p.name)?'fabric':'rubber'):'polymer',m=maps(role);
            const geometryId=p.name+'|'+material,stored=cache.vehicleGeometry.parts.get(geometryId);
            if(stored){for(const [key,value]of Object.entries(stored))p[key]=key==='uvs'?Float32Array.from(value):value;}
            else{unwrap(p);cache.vehicleGeometry.parts.set(geometryId,Object.fromEntries(['positions','normals','uvs','index','joints','weights','_surfaceCharts'].map(k=>[k,p[k]])));p.uvs=Float32Array.from(p.uvs);}
            const box=bounds(p),extents=box.hi.map((v,k)=>v-box.lo[k]).sort((a,b)=>b-a),large=['paint','secondary','armor','cargo'].includes(material)&&extents[1]>=.085;
            if(!coatingCached||!large)colorSurface(p,r);

            p.texture=m.albedo.name;p.normalTexture=m.normal.name;p.normalScale=role==='powder'?.65:role==='composite'?.75:.40;p.metallicRoughnessTexture=m.surface.name;
            for(const key of ['albedo','normal','surface']){const t=m[key];textures[t.name]=t;}
            if(['paint','secondary','armor','cargo'].includes(material)){p.metalness=r.finish==='brushed'?.78:r.finish==='composite'?.18:.12;p.roughness=Math.max(.18,Math.min(.95,r.roughness+(r.finish==='powder'?.22:r.finish==='composite'?-.08:0)+r.wear*.12));}
        }
        // Large passenger cabins have hundreds of repeated charts. Meter-scale tiled finishes
        // keep their surface detail without packing every seat into a single painted-body atlas.
        if(!['airliner','carriage','oxcart','wagon'].includes(r.form))bakePanels(parts,textures,r,cache,size);
    }
    /** Panel kit for one painted part: what the panel layer may draw on it. */
    function kitOf(p,r){
        const n=p.name,style=r.bodyStyle||'rounded',f=r.form;
        if(/wheel arch|divider|mullion|Turbine casings|Lift fan|Access door|Formed bonnet panel|Rear hatch$|Tailgate|Aero rear wing|Cargo|cargo/i.test(n))return null;
        if(/armor plate|Bolted|Replaceable armor|Plate armor/i.test(n))return'plate';
        if(n==='Sculpted body shell')return style==='armored'?'armor':style==='faceted'?'utility':'coach';
        if(n==='Crowned roof panel')return style==='rounded'?null:'roof';
        if(/Formed side equipment bays|Nose access panels/.test(n))return'bay';
        if(['hover','shuttle'].includes(f)&&/hull|keel|spine|Canopy spine/i.test(n))return'hull';
        if(['walker','drone'].includes(f))return'mech';
        if(['jet','helicopter','starfighter','starship','freighter'].includes(f)&&/hull|spine|bridge|shell|casing|module|ring|fuselage/i.test(n))return'hull';
        return null;
    }
    /** Lettering and artwork regions the panel layer leaves clean: [{o,u,v,n,hw,hh,depth}]. */
    function keepouts(parts,r){
        const out=[],L=r.length;
        for(const s of markingSpecs(parts,r)){
            let F=s.F,w=s.w,h=s.h;
            if(s.type==='equipment'){F={...s.F,o:add(s.F.o,scale(s.F.v,s.h*.22))};w=s.w*.82;h=s.h*.40;
                if(s.p.name==='Formed side equipment bays'){F.o=F.o.slice();F.o[2]=L*.16;w=Math.min(s.w*.42,L*.20);}
                if(s.p.name==='Formed avionics shell'){F.o=F.o.slice();F.o[2]=L*.17;w=r.width*.20;h=L*.10;}
                if(s.p.name==='Side fairings'){F={...s.F,o:add(s.F.o,scale(s.F.v,-s.h*.14))};h=s.h*.36;w=s.w*.78;}
            }
            out.push({o:F.o,u:F.u,v:F.v,n:F.n,hw:w/2+.05,hh:h/2+.04,depth:Math.max(s.depth,.12)});
        }
        for(const s of insigniaSpots(parts,r))out.push({o:s.F.o,u:s.F.u,v:s.F.v,n:s.F.n,hw:s.size/2+.04,hh:s.size/2+.04,depth:Math.max(s.depth,.12)});
        return out;
    }
    /** Bake large panels into individual surface charts. Material variation is
     * evaluated in world meters; opposite sides do not share a repeated stain.
     * Each chart also receives the panel layer (VehiclePanels): seams, rivets,
     * vents, grilles, hatches and stencils as height, AO and roughness, with
     * grime in the cavities and wear on what stands proud. Charts get a
     * bounded atlas; small fittings retain shared micro maps. */
    function bakePanels(parts,textures,r,cache,size){
        const oxide=lin('#884623');
        const charts=[],chosen=[],slotNames=['vehicle-coating-albedo.png','vehicle-coating-normal.png','vehicle-coating-surface.png'];
        for(const p of parts){
            if(!['paint','secondary','armor','cargo'].includes(p.surfaceRole))continue;
            const b=bounds(p),size=b.hi.map((v,k)=>v-b.lo[k]);if(size.slice().sort((a,b)=>b-a)[1]<.085)continue;
            const byChart=new Map();
            for(let i=0;i<p._surfaceCharts.length;i++){
                const id=p._surfaceCharts[i],axis=Math.floor(id/2),axes=axis===0?[2,1]:axis===1?[0,2]:[0,1];let c=byChart.get(id);
                if(!c){c={p,id,axis,sign:id%2?1:-1,axes,lo:[Infinity,Infinity],hi:[-Infinity,-Infinity],tris:[]};byChart.set(id,c);}
                for(let k=0;k<2;k++){const value=p.positions[i*3+axes[k]];c.lo[k]=Math.min(c.lo[k],value);c.hi[k]=Math.max(c.hi[k],value);}
            }
            for(let k=0;k<p.index.length;k+=3){const id=p._surfaceCharts[p.index[k]];byChart.get(id).tris.push(k);}
            const list=[...byChart.values()].filter(c=>c.hi[0]-c.lo[0]>1e-7&&c.hi[1]-c.lo[1]>1e-7);
            if(!list.length)continue;
            // Undersides are seldom seen: a third of the texel density.
            for(const c of list){c.w=c.hi[0]-c.lo[0];c.h=c.hi[1]-c.lo[1];c.k=c.axis===1&&c.sign<0?.34:1;charts.push(c);}chosen.push({p,byChart,list});
        }
        if(!charts.length)return;
        // Fixed maximum 2048×2048 (512×1024 for quick drags), texel density
        // reduced for very large recipes; tallest charts are shelved first.
        charts.sort((a,b)=>b.h*b.k-a.h*a.k||b.w*b.k-a.w*a.k);
        const quick=size===512,maxW=quick?512:2048,maxH=quick?1024:2048;
        let density=quick?95:330,layout;
        // The density steps down until the charts fit: sixteen steps stopped at
        // about 48 pixels a meter, too many for a 40 m jet the sliders offer.
        // Under one pixel a meter every chart is at its smallest already.
        for(;density>=1;){
            const a={width:maxW,shelfY:0,shelfH:0,cursorX:0};let used=0;
            for(const c of charts){const w=Math.max(12,Math.min(maxW-16,Math.ceil(c.w*density*c.k))),h=Math.max(12,Math.min(maxH-16,Math.ceil(c.h*density*c.k)));if(a.cursorX+w+8>a.width){a.shelfY+=a.shelfH;a.shelfH=0;a.cursorX=0;}c.rect={x:a.cursorX+4,y:a.shelfY+4,w,h};a.cursorX+=w+8;a.shelfH=Math.max(a.shelfH,h+8);used=Math.max(used,c.rect.y+h+4);if(used>maxH)break;}
            if(used<=maxH){layout={width:maxW,height:used<=maxH/2?maxH/2:maxH};break;}density*=.88;
        }
        if(!layout)throw Error('Vehicle coating atlas could not fit its bounded charts');
        const key=coatingKey(r),previous=cache.vehicleCoating;
        let resources;
        if(previous&&previous.key===key&&previous.layout===JSON.stringify(layout))resources=previous.resources;
        else{
            const {width,height}=layout,count=width*height,albedo=new Uint8Array(count*4),normal=new Uint8Array(count*4),surface=new Uint8Array(count*4);
            // One fill per picture: setting each of four million texels from a new array was a tenth of a vehicle's build.
            const blank=(bytes,r,g,b,a)=>{bytes.set([r,g,b,a]);for(let done=4;done<bytes.length;done*=2)bytes.copyWithin(done,0,Math.min(done,bytes.length-done));};
            blank(albedo,230,230,230,255);blank(normal,128,128,255,255);blank(surface,255,180,40,255);
            const broad=Paint.noise(r.surfaceSeed,32),stain=Paint.noise(r.surfaceSeed+17,64),rgbLinear=lin('#62503b'),sRGB=v=>Math.round(255*clamp(v<=.0031308?v*12.92:1.055*v**(1/2.4)-.055));
            const microScale=r.finish==='powder'?.65:r.finish==='composite'?.75:.40,boxes=keepouts(parts,r),style=r.bodyStyle||'rounded',density01=r.details===false?0:r.detailDensity??.6;
            const baseRough=r.roughness+(r.finish==='powder'?.22:r.finish==='composite'?-.08:0),metal=r.finish==='brushed'?.78:r.finish==='composite'?.18:.12;
            const inkLight=[.78,.79,.74].map(linear),inkDark=[.09,.11,.12].map(linear);
            for(const c of charts){
                const p=c.p,q=c.rect,base=lin(p.color),mid=bounds(p).mid,m=c.filtered=filteredMaps(r.finish,512*5*Math.max(c.w/q.w,c.h/q.h)),mw=m.albedo.width,mh=m.albedo.height,[A0,A1]=c.axes;
                // Padded chart background carries the same paint, avoiding a
                // bright border when mipmaps sample past a thin surface edge.
                // The finish maps hold bytes, so each result has 256 possible values: worked out once, not per texel and channel.
                const shades=new Uint8Array(256*3),roughs=new Uint8Array(256),metalByte=Math.round(metal*255),roughBase=Math.max(.18,Math.min(.96,baseRough+r.wear*.14));
                for(let b=0;b<256;b++){const gray=linear(b/255);for(let k=0;k<3;k++)shades[b*3+k]=sRGB(base[k]*gray*(1-r.wear*.2));roughs[b]=Math.round(clamp(roughBase*b/255)*255);}
                for(let y=q.y-4;y<q.y+q.h+4;y++)for(let x=q.x-4;x<q.x+q.w+4;x++){
                    const u=clamp((x-q.x)/q.w),v=clamp((y-q.y)/q.h),tx=((Math.floor(mix(c.lo[0],c.hi[0],u)*5*mw)%mw)+mw)%mw,ty=((Math.floor(mix(c.lo[1],c.hi[1],v)*5*mh)%mh)+mh)%mh,si=(ty*mw+tx)*4,out=(y*width+x)*4,b=m.albedo.data[si];
                    albedo[out]=shades[b*3];albedo[out+1]=shades[b*3+1];albedo[out+2]=shades[b*3+2];
                    surface[out]=255;surface[out+1]=roughs[m.surface.data[si+1]];surface[out+2]=metalByte;surface[out+3]=255;
                }
                // 1. Rasterize the surface: position, vertex color and facing per texel.
                const f=new Panels.Field(q.w,q.h,c.w/q.w,c.h/q.h,c.lo[0],c.lo[1]),n=q.w*q.h,PX=new Float32Array(n),PY=new Float32Array(n),PZ=new Float32Array(n),CR=new Float32Array(n),CG=new Float32Array(n),CB=new Float32Array(n);
                const pPos=p.positions,pCol=p.colors,pNor=p.normals,pIdx=p.index,cLo0=c.lo[0],cLo1=c.lo[1],sxU=q.w/c.w,syV=q.h/c.h,cAxis=c.axis,qw=q.w,qh=q.h;
                for(let ti=0,tlen=c.tris.length;ti<tlen;ti++){
                    const k=c.tris[ti],i0=pIdx[k]*3,i1=pIdx[k+1]*3,i2=pIdx[k+2]*3;
                    const p0x=pPos[i0],p0y=pPos[i0+1],p0z=pPos[i0+2],p1x=pPos[i1],p1y=pPos[i1+1],p1z=pPos[i1+2],p2x=pPos[i2],p2y=pPos[i2+1],p2z=pPos[i2+2];
                    const a0=(pPos[i0+A0]-cLo0)*sxU,a1=(pPos[i0+A1]-cLo1)*syV,b0=(pPos[i1+A0]-cLo0)*sxU,b1=(pPos[i1+A1]-cLo1)*syV,d0=(pPos[i2+A0]-cLo0)*sxU,d1=(pPos[i2+A1]-cLo1)*syV;
                    const den=(b1-d1)*(a0-d0)+(d0-b0)*(a1-d1);if(Math.abs(den)<1e-7)continue;
                    const invDen=1/den,bd1=b1-d1,db0=d0-b0,da1=d1-a1,ad0=a0-d0;
                    const c0r=pCol[i0],c0g=pCol[i0+1],c0b=pCol[i0+2],c1r=pCol[i1],c1g=pCol[i1+1],c1b=pCol[i1+2],c2r=pCol[i2],c2g=pCol[i2+1],c2b=pCol[i2+2];
                    const n0=Math.abs(pNor[i0+cAxis]),n1=Math.abs(pNor[i1+cAxis]),n2=Math.abs(pNor[i2+cAxis]);
                    const x0=Math.max(0,Math.floor(Math.min(a0,b0,d0))),x1=Math.min(qw-1,Math.ceil(Math.max(a0,b0,d0))),y0=Math.max(0,Math.floor(Math.min(a1,b1,d1))),y1=Math.min(qh-1,Math.ceil(Math.max(a1,b1,d1)));
                    for(let y=y0;y<=y1;y++){
                        const dy=y+.5-d1,row=y*qw;
                        for(let x=x0;x<=x1;x++){
                            const dx=x+.5-d0;
                            const u=(bd1*dx+db0*dy)*invDen,v=(da1*dx+ad0*dy)*invDen,w=1-u-v;if(u<-.00001||v<-.00001||w<-.00001)continue;
                            const t=row+x;f.cover[t]=1;PX[t]=p0x*u+p1x*v+p2x*w;PY[t]=p0y*u+p1y*v+p2y*w;PZ[t]=p0z*u+p1z*v+p2z*w;
                            CR[t]=c0r*u+c1r*v+c2r*w;CG[t]=c0g*u+c1g*v+c2g*w;CB[t]=c0b*u+c1b*v+c2b*w;f.face[t]=n0*u+n1*v+n2*w;
                        }
                    }
                }
                // 2. Lettering and artwork stay clean.
                if(boxes.length)for(let t=0;t<n;t++){if(!f.cover[t])continue;const x=PX[t],y=PY[t],z=PZ[t];for(const B of boxes){const dx=x-B.o[0],dy=y-B.o[1],dz=z-B.o[2];if(Math.abs(dx*B.n[0]+dy*B.n[1]+dz*B.n[2])<B.depth&&Math.abs(dx*B.u[0]+dy*B.u[1]+dz*B.u[2])<B.hw&&Math.abs(dx*B.v[0]+dy*B.v[1]+dz*B.v[2])<B.hh){f.keep[t]=1;break;}}}
                // 3. Panel layer. Mirrored sides share a layout.
                const kit=kitOf(p,r);
                if(kit&&density01>0&&c.k===1)Panels.detail(f,{kit,axis:c.axis,sign:c.sign,style,density:density01,seed:Panels.seedOf(p.name+'|'+c.axis+(c.axis===0?'':c.sign)+'|'+r.surfaceSeed%7)});
                // 4. Cavity (blurred height minus height) and distance to the chart edge.
                const H=f.H,blur=new Float32Array(n),tmp=new Float32Array(n),R=2;
                for(let y=0;y<q.h;y++){let s=0,cnt=0;for(let x=-R;x<q.w+R;x++){if(x+R<q.w){s+=H[y*q.w+x+R];cnt++;}if(x-R-1>=0){s-=H[y*q.w+x-R-1];cnt--;}if(x>=0)tmp[y*q.w+x]=s/cnt;}}
                for(let x=0;x<q.w;x++){let s=0,cnt=0;for(let y=-R;y<q.h+R;y++){if(y+R<q.h){s+=tmp[(y+R)*q.w+x];cnt++;}if(y-R-1>=0){s-=tmp[(y-R-1)*q.w+x];cnt--;}if(y>=0)blur[y*q.w+x]=s/cnt;}}
                const edge=new Float32Array(n);for(let t=0;t<n;t++)edge[t]=f.cover[t]?9:0;
                for(let y=0;y<q.h;y++)for(let x=0;x<q.w;x++){const t=y*q.w+x;if(!edge[t])continue;let v=edge[t];if(x>0)v=Math.min(v,edge[t-1]+1);if(y>0)v=Math.min(v,edge[t-q.w]+1);if(x===0||y===0)v=Math.min(v,1);edge[t]=v;}
                for(let y=q.h-1;y>=0;y--)for(let x=q.w-1;x>=0;x--){const t=y*q.w+x;if(!edge[t])continue;let v=edge[t];if(x<q.w-1)v=Math.min(v,edge[t+1]+1);if(y<q.h-1)v=Math.min(v,edge[t+q.w]+1);if(x===q.w-1||y===q.h-1)v=Math.min(v,1);edge[t]=v;}
                // 5. Write albedo, tangent-space normal and packed roughness/metal.
                const mAlb=m.albedo.data,mNor=m.normal.data,mSur=m.surface.data,fCov=f.cover,fT=f.T,fS=f.S,fA=f.A,fR=f.R,fM=f.M;
                const invH72=1/(r.height*.72),rGrime=r.grime,rWear=r.wear,rCorr=r.corrosion||0,rSeed=r.surfaceSeed;
                const inv2m0=1/(2*f.m0),inv2m1=1/(2*f.m1),microInv127=microScale/127;
                const chip0=linear(.47),chip1=linear(.495),chip2=linear(.52);
                const ox0=oxide[0],ox1=oxide[1],ox2=oxide[2],dr0=rgbLinear[0],dr1=rgbLinear[1],dr2=rgbLinear[2];
                const il0=inkLight[0],il1=inkLight[1],il2=inkLight[2],id0=inkDark[0],id1=inkDark[1],id2=inkDark[2];
                const mw5=5*mw,mh5=5*mh,qy=q.y,qx=q.x;
                for(let y=0;y<qh;y++){
                    const rowT=y*qw,rowOut=(qy+y)*width+qx,yInner=y>0&&y<qh-1;
                    for(let x=0;x<qw;x++){
                        const t=rowT+x;if(!fCov[t])continue;
                        const px=PX[t],py=PY[t],pz=PZ[t],a0=cAxis===0?pz:px,a1=cAxis===1?pz:py;
                        let tx=(Math.floor(a0*mw5)%mw);if(tx<0)tx+=mw;
                        let ty=(Math.floor(a1*mh5)%mh);if(ty<0)ty+=mh;
                        const si=(ty*mw+tx)<<2,out=(rowOut+x)<<2;
                        const variation=broad(px*.11+pz*.07,py*.10+pz*.037),streak=stain(px*.27+pz*.19,py*.025),low=clamp(1-py*invH72);
                        const cav=blur[t]-H[t],concave=clamp(cav*(1/.0012)),convex=clamp(-cav*(1/.0010)),rim=clamp(1-(edge[t]-1)*(1/3));
                        const dust=clamp(rGrime*(clamp(low*.75+(streak-.40)*1.3)*.72+concave*.65)),worn=rim*.8>convex?rim*.8:convex;
                        const chips=rWear*worn*clamp((hash(Math.floor(px*200+pz*71),Math.floor(py*220),rSeed)-.52)*3);
                        const pigment=(1-rWear*(.12+variation*.24))*(1+fT[t]),gray=LIN_BYTE[mAlb[si]];
                        const rust=rCorr*clamp((streak-.36)*2.1+rim*.38+concave*.22);
                        const c0=CR[t],c1=CG[t],c2=CB[t],luma=c0*.21+c1*.72+c2*.07,darkInk=luma>.30;
                        const ink0=darkInk?id0:il0,ink1=darkInk?id1:il1,ink2=darkInk?id2:il2;
                        const inkA=fS[t]*.92*(1-rWear*.5*clamp((streak+variation)-.6)),gp=gray*pigment,ao=fA[t],ch80=chips*.80,ru85=rust*.85,oxS=.65+variation*.7,drS=.55+streak*.35;
                        let v0=c0*gp;v0=(v0+(ink0-v0)*inkA)*ao;v0+=((chip0-v0)*ch80);v0+=(ox0*oxS-v0)*ru85;v0+=(dr0*drS-v0)*dust;albedo[out]=sRGBFast(v0);
                        let v1=c1*gp;v1=(v1+(ink1-v1)*inkA)*ao;v1+=((chip1-v1)*ch80);v1+=(ox1*oxS-v1)*ru85;v1+=(dr1*drS-v1)*dust;albedo[out+1]=sRGBFast(v1);
                        let v2=c2*gp;v2=(v2+(ink2-v2)*inkA)*ao;v2+=((chip2-v2)*ch80);v2+=(ox2*oxS-v2)*ru85;v2+=(dr2*drS-v2)*dust;albedo[out+2]=sRGBFast(v2);
                        albedo[out+3]=255;
                        const gx=x>0&&x<qw-1&&fCov[t-1]&&fCov[t+1]?(H[t+1]-H[t-1])*inv2m0:0;
                        const gy=yInner&&fCov[t-qw]&&fCov[t+qw]?(H[t+qw]-H[t-qw])*inv2m1:0;
                        const mx=(mNor[si]-128)*microInv127,my=(mNor[si+1]-128)*microInv127;
                        const nx=(-gx<-2.5?-2.5:-gx>2.5?2.5:-gx)+mx,ny=(-gy<-2.5?-2.5:-gy>2.5?2.5:-gy)+my,invL=127/Math.sqrt(nx*nx+ny*ny+1);
                        normal[out]=Math.round(128+nx*invL);normal[out+1]=Math.round(128+ny*invL);normal[out+2]=Math.round(128+invL);normal[out+3]=255;
                        const roughness=Math.max(.16,Math.min(.97,baseRough+rWear*.14+dust*.30+rust*.25+(variation-.5)*rWear*.20+fR[t]-inkA*.05));
                        const fm=fM[t]*rWear,met=mix(mix(metal,.80,chips>fm?chips:fm),.06,rust);
                        surface[out]=255;surface[out+1]=Math.round(clamp(roughness*mSur[si+1]*(1/255))*255);surface[out+2]=Math.round(met*255);surface[out+3]=255;
                    }
                }
            }
            resources=[albedo,normal,surface].map((data,i)=>({name:slotNames[i],width,height,data}));cache.vehicleCoating={key,size,layout:JSON.stringify(layout),resources};
        }
        for(const {p,byChart}of chosen){
            for(let i=0;i<p.positions.length/3;i++){const c=byChart.get(p._surfaceCharts[i]);if(!c.rect)continue;const q=c.rect;p.uvs[i*2]=(q.x+(p.positions[i*3+c.axes[0]]-c.lo[0])/c.w*q.w)/layout.width;p.uvs[i*2+1]=(q.y+(p.positions[i*3+c.axes[1]]-c.lo[1])/c.h*q.h)/layout.height;}
            p.texture=slotNames[0];p.normalTexture=slotNames[1];p.metallicRoughnessTexture=slotNames[2];p.roughness=p.metalness=1;p.normalScale=1;delete p.colors;
        }
        for(const t of resources)textures[t.name]=t;
        for(const p of parts)delete p._surfaceCharts;
        // Omit generic resources no longer used after the chart bake.
        const used=new Set(parts.flatMap(p=>[p.texture,p.normalTexture,p.metallicRoughnessTexture].filter(Boolean)));for(const name of Object.keys(textures))if(!used.has(name))delete textures[name];
    }
    /** Clip actual surface triangles to a decal box. Ink follows curved panels
     * and keeps their holes; a transparent rectangle never hangs off a side. */
    function project(part,F,w,h,depth,uv,offset){
        const g=new CM.Geo(),P=part.positions,N=part.normals;
        const clip=(poly,axis,limit,sign)=>{const out=[];for(let i=0;i<poly.length;i++){const a=poly[i],b=poly[(i+1)%poly.length],da=sign*a.q[axis]-limit,db=sign*b.q[axis]-limit;if(da<=0)out.push(a);if((da<=0)!==(db<=0)){const t=da/(da-db);out.push({q:a.q.map((v,j)=>mix(v,b.q[j],t)),p:a.p.map((v,j)=>mix(v,b.p[j],t)),n:a.n.map((v,j)=>mix(v,b.n[j],t))});}}return out;};
        for(let k=0;k<part.index.length;k+=3){let poly=[];for(let j=0;j<3;j++){const i=part.index[k+j],p=Array.from(P.subarray(i*3,i*3+3)),n=Array.from(N.subarray(i*3,i*3+3)),d=sub(p,F.o);poly.push({p,n,q:[dot(d,F.u),dot(d,F.v),dot(d,F.n)]});}if(dot(norm(poly.reduce((n,v)=>add(n,v.n),[0,0,0])),F.n)<.22)continue;
            for(const [axis,limit]of [[0,w/2],[1,h/2],[2,depth]])for(const sign of [-1,1]){if(!poly.length)break;poly=clip(poly,axis,limit,sign);}if(poly.length<3)continue;
            const normal=norm(poly.reduce((n,v)=>add(n,v.n),[0,0,0])),points=poly.map(v=>add(v.p,scale(norm(v.n),offset))),tex=poly.map(v=>[mix(uv[0],uv[2],v.q[0]/w+.5),mix(uv[1],uv[3],.5-v.q[1]/h)]);
            const start=g.P.length/3;g.poly(points,tex,normal);for(let i=start;i<g.P.length/3;i++){// preserve interpolated shading across the clipped boundary
                const p=[g.P[i*3],g.P[i*3+1],g.P[i*3+2]];let nearest=0,dist=Infinity;for(let j=0;j<points.length;j++){const d=Math.hypot(...sub(p,points[j]));if(d<dist){dist=d;nearest=j;}}const n=norm(poly[nearest].n);g.N.splice(i*3,3,...n);
            }
        }return g.done();
    }
    /** Glyphs are opaque surface geometry. Their aspect ratio and
     * spacing stay in meters; neither atlas filtering nor alpha thresholds can
     * erase a crossbar or close a counter. Only printable-sized captions exist. */
    function lettering(part,F,text,width,height,offset){
        const characters=Array.from(CP.cleanText(text,22)),advance=characters.reduce((n,ch)=>n+(Typeface[ch]||Typeface[' ']).advance,0),g=new CM.Geo();
        if(!advance)return g.done();
        const size=Math.min(width/(advance+.12),height/1.10);
        if(size<.025)return g.done();
        const faces=[],P=part.positions,N=part.normals;
        for(let k=0;k<part.index.length;k+=3){const ids=Array.from(part.index.subarray(k,k+3)),p=ids.map(i=>Array.from(P.subarray(i*3,i*3+3))),n=ids.map(i=>Array.from(N.subarray(i*3,i*3+3)));
            if(dot(norm(n.reduce((a,b)=>add(a,b),[0,0,0])),F.n)<.45)continue;
            const q=p.map(p=>{const d=sub(p,F.o);return[dot(d,F.u),dot(d,F.v),dot(d,F.n)];});
            if(q.every(p=>Math.abs(p[2])>Math.max(width,height)*.6)||Math.min(...q.map(v=>v[0]))>width/2||Math.max(...q.map(v=>v[0]))<-width/2||Math.min(...q.map(v=>v[1]))>height/2||Math.max(...q.map(v=>v[1]))<-height/2)continue;
            faces.push(p.map((p,i)=>({p,n:n[i],q:q[i]})));
        }
        const outlines=[];let cursor=0;
        for(const ch of characters){const glyph=Typeface[ch]||Typeface[' '];for(let k=0;k<glyph.index.length;k+=3){const outline=Array.from(glyph.index.slice(k,k+3),i=>[(glyph.positions[i*2]+cursor-advance/2)*size,(glyph.positions[i*2+1]-.50)*size]);const [a,b,c]=outline;if((b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0])<0)outline.reverse();outlines.push(outline);}cursor+=glyph.advance;}
        for(const outline of outlines){
            const lo=[Math.min(...outline.map(p=>p[0])),Math.min(...outline.map(p=>p[1]))],hi=[Math.max(...outline.map(p=>p[0])),Math.max(...outline.map(p=>p[1]))];
            for(const face of faces){if([0,1].some(d=>Math.min(...face.map(p=>p.q[d]))>hi[d]||Math.max(...face.map(p=>p.q[d]))<lo[d]))continue;let poly=face;
                for(let e=0;e<outline.length&&poly.length;e++){
                    const a=outline[e],b=outline[(e+1)%outline.length],dx=b[0]-a[0],dy=b[1]-a[1],inside=v=>dx*(v.q[1]-a[1])-dy*(v.q[0]-a[0]),next=[];
                    for(let j=0;j<poly.length;j++){const p=poly[j],q=poly[(j+1)%poly.length],d=inside(p),dd=inside(q);if(d>=-1e-10)next.push(p);if((d>=0)!==(dd>=0)){const t=d/(d-dd);next.push({q:p.q.map((v,k)=>mix(v,q.q[k],t)),p:p.p.map((v,k)=>mix(v,q.p[k],t)),n:p.n.map((v,k)=>mix(v,q.n[k],t))});}}poly=next;
                }
                if(poly.length<3)continue;const points=poly.map(v=>add(v.p,scale(norm(v.n),offset))),at=g.P.length/3,normal=norm(poly.reduce((a,b)=>add(a,b.n),[0,0,0]));g.poly(points,null,normal);
                for(let i=at;i<g.P.length/3;i++){let nearest=0,best=Infinity;for(let j=0;j<points.length;j++){const d=Math.hypot(...sub(points[j],g.P.slice(i*3,i*3+3)));if(d<best){best=d;nearest=j;}}g.N.splice(i*3,3,...norm(poly[nearest].n));}
            }
        }
        return g.done();
    }
    function artwork(type,w,h,r){
        const light=rgb('#e4e6dc'),dark=rgb('#202b31'),accent=rgb(r.accent),luma=rgb(r.paint).reduce((s,v,i)=>s+v*[.21,.72,.07][i],0),ink=luma>.58?dark:light;
        const rect=(x,y,a,b,c,d)=>x>=a&&x<=c&&y>=b&&y<=d;
        return(u,v,out)=>{
            let color=ink,alpha=0;const edge=Math.min(u,1-u,v,1-v),rule=Math.min(Math.abs(u-.035),Math.abs(u-.965),Math.abs(v-.035),Math.abs(v-.965));
            if(r.livery!=='plain'&&type!=='nameplate'){
                if(type==='hood'){
                    if(r.livery==='stripe'||r.livery==='rally'){
                        if(rect(u,v,.16,.01,.24,.99)||rect(u,v,.76,.01,.84,.99)){color=ink;alpha=.93;}
                        if(rect(u,v,.255,.01,.267,.99)||rect(u,v,.733,.01,.745,.99)){color=accent;alpha=.96;}
                    }else if(rule<.004&&edge>.02){color=ink;alpha=.78;}
                }else{
                    if(type!=='equipment'&&rule<.004&&edge>.02){color=ink;alpha=.78;}
                    if(r.livery!=='rally'&&rect(u,v,.075,.515,.92,.535)){color=accent;alpha=1;}
                    if(type==='hazard'&&v>.75&&v<.94){color=fract((u+v*.17)*8)>.52?accent:dark;alpha=1;}
                    if(r.livery==='stripe'&&rect(u,v,.075,.90,.92,.94)){color=accent;alpha=1;}
                    if(type==='equipment'&&rect(u,v,.74,.87,.92,.93)){color=accent;alpha=fract((u+v*.20)*28)>.5?1:0;}
                }
            }
            // Weathering affects the graphic stripes, never the letter geometry.
            const nick=hash(Math.floor(u*w*.5),Math.floor(v*h*.5),r.surfaceSeed),fade=r.wear*.32*(nick>.93?1:.10);
            out[0]=color[0]*(1-r.grime*.12);out[1]=color[1]*(1-r.grime*.12);out[2]=color[2]*(1-r.grime*.12);out[3]=alpha*(1-fade);
        };
    }
    /** Where paint-scheme artwork and lettering go: [{p, F, w, h, type, depth}].
     * The panel layer reserves the same regions before the coating is baked. */
    function markingSpecs(parts,r){
        const W=r.width,H=r.height,L=r.length,specs=[],find=name=>parts.find(p=>p.name===name);
        const addSpec=(name,F,w,h,type='side',depth=Math.max(W,H)*.20)=>{const p=find(name);if(p&&w>.005&&h>.005)specs.push({p,F,w,h,type,depth});};
        const place=(name,axis,sign,type,wf,hf)=>{
            const p=find(name);if(!p)return;const b=bounds(p),o=b.mid.slice(),u=axis===0?[0,0,-sign]:axis===1?[1,0,0]:[sign,0,0],v=axis===1?[0,0,-1]:[0,1,0];o[axis]=sign>0?b.hi[axis]:b.lo[axis];const a=axis===0?2:0,d=axis===1?2:1;addSpec(name,CM.frame(o,u,v),(b.hi[a]-b.lo[a])*wf,(b.hi[d]-b.lo[d])*hf,type);
        };
        for(const s of [-1,1]){place(find('Door armor plates')?'Door armor plates':'Access door',0,s,'side',.82,.72);place('Formed fuel tank',0,s,'side',.65,.46);place('Side fairings',0,s,'equipment',.73,.62);place('Formed side equipment bays',0,s,'equipment',.83,.73);}
        place('Formed bonnet panel',1,1,'hood',.96,.94);place('Nose access panels',1,1,'hood',.90,.90);place('Formed avionics shell',1,1,'equipment',.70,.67);if(r.form==='walker')addSpec('Sloped chest plate',CM.frame([0,H*.733,L*.33],[1,0,0],[0,1,0]),W*.42,H*.020,'nameplate',H*.08);
        if(r.form==='walker')for(const s of [-1,1]){
            const shoulder=find('Shoulder service plates'),shin=find('Tapered shin armor cover plates');
            if(shoulder){const b=bounds(shoulder);addSpec(shoulder.name,CM.frame([s*W*.40,H*.75,b.hi[2]],[1,0,0],[0,1,0]),W*.11,H*.043,'hazard');}
            if(shin){const b=bounds(shin);addSpec(shin.name,CM.frame([s*W*.22*r.stance,b.mid[1],b.hi[2]],[1,0,0],[0,1,0]),W*.12,(b.hi[1]-b.lo[1])*.66,'hazard',H*.15);}
        }
        if(['hover','shuttle'].includes(r.form))for(const s of [-1,1]){
            // On top of this side's engine, where the casing really is: the bodywork moves the engines out to clear the hull.
            const R=H*(r.form==='shuttle'?.18:.17)*r.engineSize,casing=find('Turbine casings');let x=s*W*(r.form==='shuttle'?.35:.36)*r.wingSpan,y=H*.45+R;
            if(casing){const P=casing.positions;let top=-Infinity,sum=0,n=0;for(let i=0;i<P.length;i+=3)if(P[i]*s>0&&P[i+1]>top)top=P[i+1];for(let i=0;i<P.length;i+=3)if(P[i]*s>0&&P[i+1]>top-R*.05){sum+=P[i];n++;}if(n){x=sum/n;y=top;}}
            addSpec('Turbine casings',CM.frame([x,y,-L*.235],[1,0,0],[0,0,-1]),R*1.45,L*.12,'equipment',R*.7);
            const wings=find('Swept airfoil wings');if(wings){const b=bounds(wings);addSpec(wings.name,CM.frame([s*W*.30,H*.49,-L*.06],[1,0,0],[0,0,-1]),W*.12,L*.16,'hazard',H*.12);}
        }
        if(r.form==='scrapBike')for(const side of [-1,1])place('Donor fuel tank',0,side,'side',.65,.65);
        if(r.form==='scrapBuggy')for(const p of parts.filter(p=>/^Replaceable bumper armor /.test(p.name)))place(p.name,2,1,'side',.68,.62);
        if(r.form==='minivan')for(const side of [-1,1])place('Minivan sliding door lower panels',0,side,'side',.78,.58);
        if(r.form.startsWith('scrap')||r.form==='warBus')for(const p of parts.filter(p=>/^Donor door panels |^Pannier salvage cases$/.test(p.name))){const b=bounds(p);place(p.name,0,b.mid[0]>0?1:-1,'side',.70,.62);}
        return specs;
    }
    /** Where the insignia goes: under the name on each door (or fuel tank),
     * ahead of the name on a flight craft's equipment bays, and on the
     * shuttle's fins. [{p, F, size, depth}] */
    function insigniaSpots(parts,r,specs=markingSpecs(parts,r)){
        const out=[],H=r.height,L=r.length,rally=r.livery==='rally';
        for(const s of specs){
            if(s.type==='side'){const size=Math.min(s.h*(rally?.26:.34),s.w*.30);out.push({p:s.p,F:{...s.F,o:add(s.F.o,scale(s.F.v,-s.h*(rally?.36:.20)))},size,depth:s.depth});}
            if(s.p.name==='Formed side equipment bays'){const o=s.F.o.slice();o[2]=-L*.05;out.push({p:s.p,F:{...s.F,o},size:Math.min(s.h*.62,L*.11),depth:s.depth});}
        }
        if(r.form==='shuttle'){const p=parts.find(p=>p.name==='Swept stabilizers');if(p){const b=bounds(p);for(const s of [-1,1])out.push({p,F:CM.frame([s>0?b.hi[0]:b.lo[0],H*.86,-L*.405],[0,0,-s],[0,1,0]),size:H*.15,depth:H*.05});}}
        return out;
    }
    /** The insignia's emblems alone (no field): color and coverage at (u, v),
     * from the design painted over black and over white. */
    function insigniaArt(design,images,r){
        const solid=c=>({...design,field:{...design.field,layout:'solid',colors:[c,c,c,c,c]}}),black=Design.prepare(solid('#000000'),1,images),white=Design.prepare(solid('#ffffff'),1,images),k=[0,0,0,255],w=[0,0,0,255];
        return(u,v,out)=>{Design.colorAt(black,u,v,k);Design.colorAt(white,u,v,w);const a=Math.max(0,Math.min(1,1-(w[0]-k[0])/255));for(let i=0;i<3;i++)out[i]=a>.004?Math.min(1,k[i]/a/255)*(1-r.grime*.12):0;const nick=hash(Math.floor(u*90),Math.floor(v*90),r.surfaceSeed+5);out[3]=a*(1-r.wear*.4*(nick>.9?1:.08));};
    }
    // Hardware lettering and emblems must never be painted across: handles,
    // latches, lamps, mirrors, vents and fasteners standing on the panel.
    const FIXTURE=/handle|latch|lamp|light|mirror|vane|louver|fastener|socket|bolt|rib|grille|vent|filler|hinge|antenna|wiper|marker/i;
    /** Moves (or narrows) a caption of `width` x `height` centred at F.o
     * along F.u into the nearest stretch of the spec's panel that no fixture
     * crosses at the caption's height. Returns the new frame and width. */
    function clearSpan(parts,s,F,width,height,need=width){
        const margin=height*.30,band=height*.62,blocked=[],reach=Math.max(.04,Math.min(s.depth*.5,Math.max(width,height)*.5));
        for(const p of parts){
            if(p===s.p||!FIXTURE.test(p.name))continue;const P=p.positions;
            for(let k=0;k<p.index.length;k+=3){
                let lo=Infinity,hi=-Infinity,vlo=Infinity,vhi=-Infinity,near=false;
                for(let j=0;j<3;j++){const i=p.index[k+j],d=[P[i*3]-F.o[0],P[i*3+1]-F.o[1],P[i*3+2]-F.o[2]],u=dot(d,F.u),v=dot(d,F.v),n=dot(d,F.n);lo=Math.min(lo,u);hi=Math.max(hi,u);vlo=Math.min(vlo,v);vhi=Math.max(vhi,v);if(Math.abs(n)<reach)near=true;}
                if(near&&vhi>-band&&vlo<band&&hi>-width&&lo<width)blocked.push([lo-margin,hi+margin]);
            }
        }
        if(!blocked.length)return{F,width};
        blocked.sort((a,b)=>a[0]-b[0]);const free=[];let at=-width/2-s.w*.04;const end=width/2+s.w*.04;
        for(const [a,b]of blocked){if(a>at)free.push([at,Math.min(a,end)]);at=Math.max(at,b);if(at>=end)break;}
        if(at<end)free.push([at,end]);
        const spans=free.filter(([a,b])=>b-a>1e-6);if(!spans.length)return{F,width:0};
        const fits=spans.filter(([a,b])=>b-a>=need),pick=fits.length?fits.sort((x,y)=>Math.abs(Math.max(x[0]+need/2,Math.min(x[1]-need/2,0)))-Math.abs(Math.max(y[0]+need/2,Math.min(y[1]-need/2,0))))[0]:spans.sort((x,y)=>(y[1]-y[0])-(x[1]-x[0]))[0];
        const room=pick[1]-pick[0],w=Math.min(width,room),c=Math.max(pick[0]+Math.min(need,room)/2,Math.min(pick[1]-Math.min(need,room)/2,0));
        return{F:{...F,o:add(F.o,scale(F.u,c))},width:w};
    }
    /** The width a caption really takes (lettering() scales to fit both limits). */
    function captionWidth(text,width,height){const advance=Array.from(CP.cleanText(text,22)).reduce((n,ch)=>n+(Typeface[ch]||Typeface[' ']).advance,0);if(!advance)return 0;const size=Math.min(width/(advance+.12),height/1.10);return size*(advance+.12);}
    function decorate(parts,textures,r,cache={},images={}){
        const W=r.width,H=r.height,L=r.length,specs=markingSpecs(parts,r);
        const insignia=r.insignia&&r.insignia.layers&&r.insignia.layers.length?r.insignia:null,named=insignia?Design.pictures(insignia):[];
        const key=JSON.stringify([r.livery,r.markings,r.paint,r.secondary,r.accent,r.wear,r.grime,r.surfaceSeed,specs.map(s=>[s.type,Math.round(s.w/s.h*100),s.p.color]),insignia,named.map(n=>images[n]?[n,images[n].width,images[n].height,images[n].version||0]:n)]);
        let kept=cache.vehicleArtwork;
        if(!kept||kept.key!==key){
            const a=CP.atlas(1024,1024,[255,255,255,0]),regions=new Map();
            for(const s of specs){const id=s.type+'|'+Math.round(s.w/s.h*100)+'|'+s.p.color;if(regions.has(id))continue;const aspect=s.w/s.h,w=aspect>=1?512:Math.max(128,Math.round(384*aspect)),h=aspect>=1?Math.max(96,Math.round(512/aspect)):384,region=CP.region(a,w,h);CP.fill(a,region,artwork(s.type,w,h,{...r,paint:s.p.color}));regions.set(id,region);}
            if(insignia){const region=CP.region(a,256,256);CP.fill(a,region,insigniaArt(insignia,images,r));regions.set('insignia',region);}
            kept={key,image:{name:'vehicle-markings.png',width:a.width,height:a.height,data:a.data},regions:[...regions].map(([id,q])=>[id,[(q.x+.5)/a.width,(q.y+.5)/a.height,(q.x+q.w-.5)/a.width,(q.y+q.h-.5)/a.height]])};cache.vehicleArtwork=kept;
        }
        const regions=new Map(kept.regions),meshes=[],offset=Math.min(W,H,L)*.0007;
        for(const s of specs){const uv=regions.get(s.type+'|'+Math.round(s.w/s.h*100)+'|'+s.p.color),m=project(s.p,s.F,s.w,s.h,s.depth,uv,offset);if(m.index.length)meshes.push(m);}
        if(insignia&&regions.has('insignia'))for(const s of insigniaSpots(parts,r,specs)){const spec=specs.find(q=>q.p===s.p&&Math.abs(dot(sub(s.F.o,q.F.o),q.F.n))<1e-6)||{p:s.p,w:s.size,depth:s.depth},clear=clearSpan(parts,spec,s.F,s.size,s.size);if(clear.width<s.size*.999)continue;const m=project(s.p,clear.F,s.size,s.size,s.depth,regions.get('insignia'),offset*1.3);if(m.index.length)meshes.push(m);}
        if(meshes.length){const mesh=CM.merge(meshes);CM.skin(mesh,0);parts.push({...mesh,name:'Vehicle markings',surfaceRole:'ink',texture:kept.image.name,color:'#ffffff',roughness:.76,metalness:0,cutout:true,alphaCutoff:.5});textures[kept.image.name]=kept.image;}
        const letters=[];
        for(const s of specs){
            let text=r.markings,w=s.w*.82,h=s.h*.40,shift=s.h*.22;
            if(r.livery==='rally'&&s.type==='side'){text=(text.match(/\d+/)||[text])[0];w=s.w*.56;h=s.h*(insignia?.50:.68);shift=insignia?s.h*.14:0;}
            if(s.type==='hood'){if(r.livery!=='rally')continue;text=(text.match(/\d+/)||[text])[0];w=s.w*.42;h=s.h*.30;shift=0;}
            if(s.type==='hazard'||s.p.name==='Turbine casings'){text=(text.match(/\d+/)||[])[0]||'';w=s.w*.70;h=s.h*.30;shift=s.h*.12;}
            if(s.type==='nameplate'){w=s.w*.96;h=s.h;shift=0;}
            if(s.p.name==='Formed fuel tank'&&r.fairing!=='naked')continue;
            if(s.p.name==='Side fairings'||s.p.name==='Formed fuel tank'){shift=-s.h*.14;h=s.h*.36;w=s.w*.78;}
            if(!text)continue;
            const F={...s.F,o:add(s.F.o,scale(s.F.v,shift))};
            // The forward flight bay is clear of the central latch, rear
            // cooling ribs and wing root. A generic centered caption was not.
            if(s.p.name==='Formed side equipment bays'){F.o[2]=L*.16;w=Math.min(s.w*.42,L*.20);}
            if(s.p.name==='Formed avionics shell'){F.o[2]=L*.17;w=W*.20;h=L*.10;}
            const clear=clearSpan(parts,s,F,w,h,captionWidth(text,w,h));
            const m=lettering(s.p,clear.F,text,clear.width,h,offset*1.6);if(!m.index.length)continue;
            const ink=rgb(s.p.color).reduce((n,v,i)=>n+v*[.21,.72,.07][i],0)>.58?'#202b31':'#e4e6dc',color=lin(ink);m.colors=Float32Array.from({length:m.positions.length},(_,i)=>color[i%3]);letters.push(m);
        }
        if(letters.length){const mesh=CM.merge(letters);mesh.colors=Float32Array.from(letters.flatMap(m=>Array.from(m.colors)));CM.skin(mesh,0);parts.push({...mesh,name:'Vehicle lettering',surfaceRole:'ink',color:'#ffffff',roughness:.8,metalness:0});}

    }
    const api={maps,apply,bounds,project,lettering,decorate,fittings,markingSpecs,kitOf,keepouts};root.RRVehicleFinish=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
