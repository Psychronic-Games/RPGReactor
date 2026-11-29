'use strict';
// The hover transport's and the shuttle's engines and lift fans stand clear of the hull, the wing and each other at
// every slider setting; the fans spin about their own hubs; every vehicle form names its front.
const test=require('node:test'),assert=require('node:assert/strict');
const V=require('../src/forge/Props/VehicleProp.js'),B=require('../src/forge/Props/VehicleBodywork.js');

/** A build, with the bodywork's context (hull skin, fans and every mesh by name before the merge). */
const BUILT=new Map();
function built(recipe){
    const key=JSON.stringify(recipe);if(BUILT.has(key))return BUILT.get(key);
    const flight=B.flight;let c=null;
    B.flight=function(context){c=context;return flight.call(this,context);};
    try{const r=V.build(recipe),out={r,c};BUILT.set(key,out);return out;}finally{B.flight=flight;}
}
const meshes=(c,name)=>[...c.groups].filter(([key])=>key.split('|')[1]===name).flatMap(([,list])=>list);
function points(c,name,fn){for(const m of meshes(c,name))for(let i=0;i<m.positions.length;i+=3)fn(m.positions[i],m.positions[i+1],m.positions[i+2]);}
/** Whether (x, y) lies inside the hull's section at z, shrunk by `margin`. */
function inHull(skin,x,y,z,margin){
    const ring=Array.from({length:180},(_,i)=>skin(z,i/180*2*Math.PI,-margin));let inside=false;
    for(let i=0,j=ring.length-1;i<ring.length;j=i++){const [xi,yi]=ring[i],[xj,yj]=ring[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)inside=!inside;}
    return inside;
}
const EQUIPMENT=['Turbine casings','Nozzle lips','Engine intake lips','Lift fan shrouds','Lift fan hubs','Lift fan blades','Outboard cargo pods'];
const CASES=[];
for(const form of ['hover','shuttle'])for(const bodyStyle of ['rounded','faceted','armored'])for(const [wingSpan,engineSize] of [[.7,1.4],[1.4,.7]])
    CASES.push({...V.fromPreset(form),bodyStyle,wingSpan,engineSize,flightFit:['transport','interceptor','cargo'][CASES.length%3]});
for(const dims of [{width:1.4,height:2.2,length:3},{width:4,height:1,length:9},{width:2.65,height:1.45,length:5.08}])CASES.push({...V.fromPreset('hover'),...dims,wingSpan:.7,engineSize:1.4,bodyStyle:'faceted'});

test('engines, intakes and lift fans stand outside the hull',()=>{
    for(const recipe of CASES){
        const {c}=built(recipe),L=c.L,label=`${recipe.form}/${recipe.bodyStyle} span ${recipe.wingSpan} engine ${recipe.engineSize} ${recipe.width}x${recipe.height}x${recipe.length}`;
        // Points beyond the hull's widest reach are outside it without the section test.
        let reach=0;for(let i=0;i<=40;i++)for(let k=0;k<72;k++)reach=Math.max(reach,Math.abs(c.hullSkin(-L*.5+L*.99*i/40,k/72*2*Math.PI)[0]));
        for(const name of EQUIPMENT){let inside=0;points(c,name,(x,y,z)=>{if(Math.abs(x)<reach*1.02&&z>-L*.49&&z<L*.49&&inHull(c.hullSkin,x,y,z,.005))inside++;});assert.equal(inside,0,`${label}: ${name} has ${inside} points inside the hull`);}
    }
});

test('the hover transport\'s lift fans clear the engines, the wing and the landing gear, and hang on pylons',()=>{
    for(const recipe of CASES.filter(r=>r.form==='hover')){
        const {c,r}=built(recipe),H=c.H,label=`${recipe.bodyStyle} span ${recipe.wingSpan} engine ${recipe.engineSize} ${recipe.width}x${recipe.height}x${recipe.length}`;
        assert.equal(c.fans.length,4,label);
        // The engine nacelle as a cylinder along z: its casing's points on one side.
        for(const s of [-1,1]){
            let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
            points(c,'Turbine casings',(x,y,z)=>{if(x*s<=0)return;const p=[x,y,z];for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],p[k]);hi[k]=Math.max(hi[k],p[k]);}});
            for(const f of c.fans.filter(f=>f.at[0]*s>0)){
                const overlaps=f.at[2]+f.radius>lo[2]&&f.at[2]-f.radius<hi[2]&&f.at[0]*s+f.radius>lo[0]*s-(hi[0]-lo[0])&&Math.abs(f.at[0])-f.radius<Math.max(Math.abs(lo[0]),Math.abs(hi[0]));
                assert.ok(!overlaps||f.at[2]-f.radius>=hi[2]||f.at[2]+f.radius<=lo[2],`${label}: a lift fan at z ${f.at[2].toFixed(2)} meets the engine (z ${lo[2].toFixed(2)} to ${hi[2].toFixed(2)})`);
            }
        }
        for(const f of c.fans){
            const within=(x,z)=>Math.hypot(x-f.at[0],z-f.at[2])<f.radius*1.02;
            let top=-Infinity;points(c,'Lift fan shrouds',(x,y,z)=>{if(within(x,z))top=Math.max(top,y);});
            let wing=Infinity;points(c,'Swept airfoil wings',(x,y,z)=>{if(within(x,z))wing=Math.min(wing,y);});
            assert.ok(top<wing,`${label}: a lift fan's shroud (top ${top.toFixed(3)}) reaches the wing's underside (${wing.toFixed(3)})`);
            for(const part of ['Landing strut housings','Landing pistons','Landing braces','Landing feet']){
                let met=0;points(c,part,(x,y,z)=>{if(within(x,z)&&y>f.at[1]-H*.09&&y<f.at[1]+H*.035)met++;});
                assert.equal(met,0,`${label}: ${part} passes through a lift fan`);
            }
        }
        assert.ok(meshes(c,'Lift fan pylons').length>=8,`${label}: each fan on two pylons`);
    }
});

test('each lift fan spins about its own hub, about its own axis',()=>{
    const {r,c}=built({...V.fromPreset('hover'),motion:'fly'}),regions=r.sidecarExtra.parts.filter(p=>/^Lift fan \d$/.test(p.name));
    assert.equal(regions.length,4);
    const low=c.fans[0].at[1]-regions.find(p=>p.name==='Lift fan 1').pivot[1];
    for(const region of regions){
        const fan=c.fans[Number(region.name.slice(-1))-1];
        assert.deepEqual(region.pivot.map(v=>+v.toFixed(3)),[fan.at[0],fan.at[1]-low,fan.at[2]].map(v=>+v.toFixed(3)),region.name+' pivot is its hub');
        // The region's own triangles, centred on the pivot across the spin axis.
        let lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(const [mesh,runs] of Object.entries(region.meshes)){const p=r.parts[mesh];for(const [start,count] of runs)for(let t=start;t<start+count;t++)for(let k=0;k<3;k++){const v=p.index[t*3+k];for(let a=0;a<3;a++){lo[a]=Math.min(lo[a],p.positions[v*3+a]);hi[a]=Math.max(hi[a],p.positions[v*3+a]);}}}
        for(const a of [0,2])assert.ok(Math.abs((lo[a]+hi[a])/2-region.pivot[a])<.002,`${region.name}: centred on its pivot (${a?'z':'x'})`);
        const rule=r.sidecarExtra.animations.find(rule=>rule.part===region.name);
        assert.equal(rule.type,'spin');assert.equal(rule.axis,'y');
    }
});

test('every vehicle form names its front, and flying forms are built nose to +z',()=>{
    // Every flying form and two on the ground (the airliner's build alone takes seconds).
    for(const form of V.FORMS.map(f=>f[0]).filter(f=>!V.GROUND.has(f)&&f!=='airliner').concat('compact','motorcycle')){
        const r=V.build(V.fromPreset(form));
        assert.equal(r.sidecarExtra.vehicle&&r.sidecarExtra.vehicle.forward,'+z',form+' names its front');
        if(V.GROUND.has(form))continue;
        let sum=0,n=0;for(const p of r.parts)if(/glass/i.test(p.surfaceRole))for(let i=2;i<p.positions.length;i+=3){sum+=p.positions[i];n++;}
        if(n)assert.ok(sum/n>0,form+': its glass is toward +z');
    }
});
