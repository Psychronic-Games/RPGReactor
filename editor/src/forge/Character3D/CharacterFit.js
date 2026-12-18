/**
 * Clothing that knows what it is worn over. Every garment is laid and draped from the body's clothing helpers, which
 * can't follow every proportion or detail; this is the last word. Going out from the skin, each garment finds the
 * nearest point of the real surface under it (the finished skin, then the garments already settled) and any part that
 * dips in, or lies closer than a hair's breadth, moves out. The move spreads through the cloth so it lifts like fabric
 * over a shape instead of spiking. It only ever adds room, so a body of any proportions, and any garment, is covered
 * by the same rule. Pieces of one garment are sewn together and never push each other.
 */
(function(root){
    'use strict';
    const CELL=.04,SKIN_GAP=.0012,LAYER_GAP=.0016,TUCK_GAP=.006,SPREAD=.8,ROUNDS=8,SMOOTH=6;
    const key=(x,y,z)=>((x+1024)*2048+(y+1024))*2048+(z+1024);

    /**
     * Triangles on a grid: each listed in every cell within reach of it, so a point reads one cell. A cell lists
     * hundreds of a fine skin's triangles; each is kept in flat arrays with a bounding sphere, and one whose sphere
     * lies farther than the nearest found so far is passed over (it can't be nearer), so a query reads a few closely.
     */
    function Surface(){
        // The grid is made when the surface is first asked (`grid`), in one pass over every triangle's box of cells:
        // each cell's triangles in the order they were added, read by index. Flat typed buffers avoid per-triangle
        // JS array boxing and cut settle/hug time on integrated laptops.
        let cap=2048,count=0;
        let T=new Float64Array(cap*17),N=new Float32Array(cap*3),F=new Int32Array(cap),B=new Int32Array(cap*6);
        let minX=Infinity,minY=Infinity,minZ=Infinity,maxX=-Infinity,maxY=-Infinity,maxZ=-Infinity;
        let made=null,stamp=null,queryId=0;
        const grow=()=>{
            cap*=2;
            const nT=new Float64Array(cap*17);nT.set(T);T=nT;
            const nN=new Float32Array(cap*3);nN.set(N);N=nN;
            const nF=new Int32Array(cap);nF.set(F);F=nF;
            const nB=new Int32Array(cap*6);nB.set(B);B=nB;
        };
        const grid=()=>{
            const lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
            for(let i=0,lim=count*6;i<lim;i+=6){
                if(B[i]<lo[0])lo[0]=B[i];if(B[i+1]<lo[1])lo[1]=B[i+1];if(B[i+2]<lo[2])lo[2]=B[i+2];
                if(B[i+3]>hi[0])hi[0]=B[i+3];if(B[i+4]>hi[1])hi[1]=B[i+4];if(B[i+5]>hi[2])hi[2]=B[i+5];
            }
            const nx=count?hi[0]-lo[0]+1:0,ny=count?hi[1]-lo[1]+1:0,nz=count?hi[2]-lo[2]+1:0,total=nx*ny*nz;
            // (A surface too far-flung for a box of cells, a stray point a kilometer off: its cells in a map, as before.)
            if(!(total<=2e7)){
                const map=new Map();
                for(let id=0;id<count;id++){const o=id*6;for(let x=B[o];x<=B[o+3];x++)for(let y=B[o+1];y<=B[o+4];y++)for(let z=B[o+2];z<=B[o+5];z++){const k=key(x,y,z);let list=map.get(k);if(!list)map.set(k,list=[]);list.push(id);}}
                return (made={map});
            }
            const starts=new Int32Array(total+1);
            const lo0=lo[0],lo1=lo[1],lo2=lo[2];
            for(let id=0;id<count;id++){const o=id*6,x0=B[o]-lo0,x1=B[o+3]-lo0,y0=B[o+1]-lo1,y1=B[o+4]-lo1,z0=B[o+2],z1=B[o+5];for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const row=(x*ny+y)*nz-lo2;for(let z=z0;z<=z1;z++)starts[row+z+1]++;}}
            for(let c=0;c<total;c++)starts[c+1]+=starts[c];
            const next=starts.slice(0,total),ids=new Int32Array(starts[total]);
            for(let id=0;id<count;id++){const o=id*6,x0=B[o]-lo0,x1=B[o+3]-lo0,y0=B[o+1]-lo1,y1=B[o+4]-lo1,z0=B[o+2],z1=B[o+5];for(let x=x0;x<=x1;x++)for(let y=y0;y<=y1;y++){const row=(x*ny+y)*nz-lo2;for(let z=z0;z<=z1;z++)ids[next[row+z]++]=id;}}
            return (made={lo,nx,ny,nz,starts,ids});
        };
        const addCoords=(ax,ay,az,bx,by,bz,cx0,cy0,cz0,flip,face)=>{
            const e1x=bx-ax,e1y=by-ay,e1z=bz-az,e2x=cx0-ax,e2y=cy0-ay,e2z=cz0-az;
            const nx0=e1y*e2z-e1z*e2y,ny0=e1z*e2x-e1x*e2z,nz0=e1x*e2y-e1y*e2x;
            const l=Math.hypot(nx0,ny0,nz0);if(l<1e-12)return;
            if(count>=cap)grow();
            const s=(flip?-1:1)/l;
            const d11=e1x*e1x+e1y*e1y+e1z*e1z,d12=e1x*e2x+e1y*e2y+e1z*e2z,d22=e2x*e2x+e2y*e2y+e2z*e2z;
            const cx=(ax+bx+cx0)/3,cy=(ay+by+cy0)/3,cz=(az+bz+cz0)/3;
            const da=(ax-cx)**2+(ay-cy)**2+(az-cz)**2,db=(bx-cx)**2+(by-cy)**2+(bz-cz)**2,dc=(cx0-cx)**2+(cy0-cy)**2+(cz0-cz)**2;
            const r=Math.sqrt(da>db?(da>dc?da:dc):(db>dc?db:dc))*(1+1e-6)+1e-9;
            const o=count*17,n3=count*3,b6=count*6;
            T[o]=ax;T[o+1]=ay;T[o+2]=az;T[o+3]=e1x;T[o+4]=e1y;T[o+5]=e1z;T[o+6]=e2x;T[o+7]=e2y;T[o+8]=e2z;
            T[o+9]=d11;T[o+10]=d12;T[o+11]=d22;T[o+12]=d11*d22-d12*d12;T[o+13]=cx;T[o+14]=cy;T[o+15]=cz;T[o+16]=r;
            N[n3]=nx0*s;N[n3+1]=ny0*s;N[n3+2]=nz0*s;F[count]=face;
            const invC=1/CELL;
            const loX=ax<bx?(ax<cx0?ax:cx0):(bx<cx0?bx:cx0),hiX=ax>bx?(ax>cx0?ax:cx0):(bx>cx0?bx:cx0);
            const loY=ay<by?(ay<cy0?ay:cy0):(by<cy0?by:cy0),hiY=ay>by?(ay>cy0?ay:cy0):(by>cy0?by:cy0);
            const loZ=az<bz?(az<cz0?az:cz0):(bz<cz0?bz:cz0),hiZ=az>bz?(az>cz0?az:cz0):(bz>cz0?bz:cz0);
            if(loX-CELL<minX)minX=loX-CELL;if(hiX+CELL>maxX)maxX=hiX+CELL;
            if(loY-CELL<minY)minY=loY-CELL;if(hiY+CELL>maxY)maxY=hiY+CELL;
            if(loZ-CELL<minZ)minZ=loZ-CELL;if(hiZ+CELL>maxZ)maxZ=hiZ+CELL;
            // Store each triangle in its exact AABB cells (no +-CELL 27x bloat); nearest() queries center cell first
            // then prunes neighbor cells by box distance < best, checking ~20 tris instead of ~600.
            B[b6]=Math.floor(loX*invC);B[b6+1]=Math.floor(loY*invC);B[b6+2]=Math.floor(loZ*invC);
            B[b6+3]=Math.floor(hiX*invC);B[b6+4]=Math.floor(hiY*invC);B[b6+5]=Math.floor(hiZ*invC);
            count++;made=null;
        };
        const add=(a,b,c,flip,face)=>addCoords(a[0],a[1],a[2],b[0],b[1],b[2],c[0],c[1],c[2],flip,face);
        /** The nearest surface point's signed distance (below 0: inside) and its outward normal, or null with nothing near. */
        let qx=0,qy=0,qz=0,qBest=0,qBestSqrt=0,qBestId=-1,qBestQx=0,qBestQy=0,qBestQz=0,qBestOver=false,qId=0;
        const scanCell=(list,from,end)=>{
            const x=qx,y=qy,z=qz,st=stamp,qid=qId;
            let best=qBest,bestSqrt=qBestSqrt,bestId=qBestId,bQx=qBestQx,bQy=qBestQy,bQz=qBestQz,bOver=qBestOver;
            for(let i=from;i<end;i++){
                const id=list[i];
                if(st[id]===qid)continue;
                st[id]=qid;
                const o=id*17;
                const sx=x-T[o+13],sy=y-T[o+14],sz=z-T[o+15],rad=T[o+16];
                const d2s=sx*sx+sy*sy+sz*sz,lim=rad+bestSqrt;
                if(d2s>lim*lim)continue;
                const px=x-T[o],py=y-T[o+1],pz=z-T[o+2];
                const e1x=T[o+3],e1y=T[o+4],e1z=T[o+5],e2x=T[o+6],e2y=T[o+7],e2z=T[o+8];
                const d=e1x*px+e1y*py+e1z*pz,e=e2x*px+e2y*py+e2z*pz,d11=T[o+9],d12=T[o+10],d22=T[o+11],det=T[o+12];
                let u=d22*d-d12*e,v=d11*e-d12*d;
                const over=u>=0&&v>=0&&u+v<=det;
                if(u<0)u=0;if(v<0)v=0;if(u+v>det){const k=det/(u+v);u*=k;v*=k;}
                const invDet=det?1/det:1;u*=invDet;v*=invDet;
                const rx=px-e1x*u-e2x*v,ry=py-e1y*u-e2y*v,rz=pz-e1z*u-e2z*v,dd=rx*rx+ry*ry+rz*rz;
                if(dd<best){best=dd;bestSqrt=Math.sqrt(dd);bestId=id;bQx=rx;bQy=ry;bQz=rz;bOver=over;}
            }
            qBest=best;qBestSqrt=bestSqrt;qBestId=bestId;qBestQx=bQx;qBestQy=bQy;qBestQz=bQz;qBestOver=bOver;
        };
        const nearest=(x,y,z,out)=>{
            if(x<minX||x>maxX||y<minY||y>maxY||z<minZ||z>maxZ)return false;
            const g=made||grid();
            if(!stamp||stamp.length<count)stamp=new Int32Array(count);
            qId=++queryId;qx=x;qy=y;qz=z;
            qBest=CELL*CELL+1e-12;qBestSqrt=CELL+1e-6;qBestId=-1;
            const invC=1/CELL;
            const cx=Math.floor(x*invC),cy=Math.floor(y*invC),cz=Math.floor(z*invC);
            const dxNeg=x-cx*CELL,dxPos=(cx+1)*CELL-x;
            const dyNeg=y-cy*CELL,dyPos=(cy+1)*CELL-y;
            const dzNeg=z-cz*CELL,dzPos=(cz+1)*CELL-z;
            if(g.map){
                const cList=g.map.get(key(cx,cy,cz));
                if(cList)scanCell(cList,0,cList.length);
                for(let di=-1;di<=1;di++){
                    const ddx=di<0?dxNeg:di>0?dxPos:0,ddx2=ddx*ddx;
                    if(ddx2>=qBest)continue;
                    for(let dj=-1;dj<=1;dj++){
                        const ddy=dj<0?dyNeg:dj>0?dyPos:0,ddxy2=ddx2+ddy*ddy;
                        if(ddxy2>=qBest)continue;
                        for(let dk=-1;dk<=1;dk++){
                            if(!di&&!dj&&!dk)continue;
                            const ddz=dk<0?dzNeg:dk>0?dzPos:0;
                            if(ddxy2+ddz*ddz>=qBest)continue;
                            const list=g.map.get(key(cx+di,cy+dj,cz+dk));
                            if(list)scanCell(list,0,list.length);
                        }
                    }
                }
            }else{
                const gx=cx-g.lo[0],gy=cy-g.lo[1],gz=cz-g.lo[2],nx=g.nx,ny=g.ny,nz=g.nz,ids=g.ids,starts=g.starts;
                if(gx>=0&&gy>=0&&gz>=0&&gx<nx&&gy<ny&&gz<nz){
                    const cell=(gx*ny+gy)*nz+gz;
                    if(starts[cell]<starts[cell+1])scanCell(ids,starts[cell],starts[cell+1]);
                }
                for(let di=-1;di<=1;di++){
                    const ix=gx+di;
                    if(ix<0||ix>=nx)continue;
                    const ddx=di<0?dxNeg:di>0?dxPos:0,ddx2=ddx*ddx;
                    if(ddx2>=qBest)continue;
                    const ixny=ix*ny;
                    for(let dj=-1;dj<=1;dj++){
                        const iy=gy+dj;
                        if(iy<0||iy>=ny)continue;
                        const ddy=dj<0?dyNeg:dj>0?dyPos:0,ddxy2=ddx2+ddy*ddy;
                        if(ddxy2>=qBest)continue;
                        const row=(ixny+iy)*nz;
                        for(let dk=-1;dk<=1;dk++){
                            if(!di&&!dj&&!dk)continue;
                            const iz=gz+dk;
                            if(iz<0||iz>=nz)continue;
                            const ddz=dk<0?dzNeg:dk>0?dzPos:0;
                            if(ddxy2+ddz*ddz>=qBest)continue;
                            const cell=row+iz,from=starts[cell],end=starts[cell+1];
                            if(from<end)scanCell(ids,from,end);
                        }
                    }
                }
            }
            if(qBestId<0||qBest>CELL*CELL)return false;
            const n3=qBestId*3,nx=N[n3],ny=N[n3+1],nz=N[n3+2];
            out.d=qBestQx*nx+qBestQy*ny+qBestQz*nz;
            if(out.n){out.n[0]=nx;out.n[1]=ny;out.n[2]=nz;}else out.n=[nx,ny,nz];
            out.over=qBestOver;out.face=F[qBestId];
            return true;
        };
        return{add,addCoords,nearest};
    }

    /**
     * A garment's triangles into the surface, outward by the skin: a piece's own winding isn't reliable (a skirt's faces
     * turn either way), and a face taken backwards would push the next layer in. Far from any skin, the winding stands.
     */
    function addLaid(surface,skin,laid,flips){
        const P=laid.positions,I=laid.index,B=laid.base,bLen=B?B.length:0,hit={d:0,n:[0,0,0]};
        for(let t=0,ti=0;t<I.length;t+=3,ti++){
            const ia=I[t]*3,ib=I[t+1]*3,ic=I[t+2]*3;
            const ax=P[ia],ay=P[ia+1],az=P[ia+2],bx=P[ib],by=P[ib+1],bz=P[ib+2],cx=P[ic],cy=P[ic+1],cz=P[ic+2];
            let flip;
            if(flips&&flips[ti]!==2){flip=flips[ti]===1;}
            else{
                const nx=(by-ay)*(cz-az)-(bz-az)*(cy-ay),ny=(bz-az)*(cx-ax)-(bx-ax)*(cz-az),nz=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
                if(bLen>ia+2&&bLen>ib+2&&bLen>ic+2){
                    // Fast 3ns outward check using the body surface point directly beneath this cloth triangle (`laid.base`).
                    const ox=ax+bx+cx-(B[ia]+B[ib]+B[ic]),oy=ay+by+cy-(B[ia+1]+B[ib+1]+B[ic+1]),oz=az+bz+cz-(B[ia+2]+B[ib+2]+B[ic+2]);
                    if(ox*ox+oy*oy+oz*oz>1e-10){
                        flip=nx*ox+ny*oy+nz*oz<0;
                    }else{
                        const mx=(ax+bx+cx)/3,my=(ay+by+cy)/3,mz=(az+bz+cz)/3;
                        flip=!!(skin.nearest(mx,my,mz,hit)&&nx*hit.n[0]+ny*hit.n[1]+nz*hit.n[2]<0);
                    }
                }else{
                    const mx=(ax+bx+cx)/3,my=(ay+by+cy)/3,mz=(az+bz+cz)/3;
                    flip=!!(skin.nearest(mx,my,mz,hit)&&nx*hit.n[0]+ny*hit.n[1]+nz*hit.n[2]<0);
                }
                if(flips)flips[ti]=flip?1:0;
            }
            surface.addCoords(ax,ay,az,bx,by,bz,cx,cy,cz,flip,t);
        }
    }

    /** Whether anything in `parts` lies over `point`, within `reach` along `normal`. */
    function covered(point,normal,parts,reach=.05){
        const [px,py,pz]=point,[nx,ny,nz]=normal;
        for(const part of parts){
            const P=part.positions,I=part.index;
            if(!P||!I||part.opacity<1)continue;
            for(let t=0;t<I.length;t+=3){
                const i=I[t]*3,j=I[t+1]*3,k=I[t+2]*3,ax=P[i]-px,ay=P[i+1]-py,az=P[i+2]-pz;
                // Off to one side altogether: all three corners, as a large face's first corner can lie far away.
                if(Math.min(P[i],P[j],P[k])>px+reach||Math.max(P[i],P[j],P[k])<px-reach||Math.min(P[i+1],P[j+1],P[k+1])>py+reach||Math.max(P[i+1],P[j+1],P[k+1])<py-reach)continue;
                const ex=P[j]-P[i],ey=P[j+1]-P[i+1],ez=P[j+2]-P[i+2],fx=P[k]-P[i],fy=P[k+1]-P[i+1],fz=P[k+2]-P[i+2];
                const qx=ny*fz-nz*fy,qy=nz*fx-nx*fz,qz=nx*fy-ny*fx,det=ex*qx+ey*qy+ez*qz;
                if(Math.abs(det)<1e-12)continue;
                const tx=-ax,ty=-ay,tz=-az,u=(tx*qx+ty*qy+tz*qz)/det;
                if(u<0||u>1)continue;
                const rx=ty*ez-tz*ey,ry=tz*ex-tx*ez,rz=tx*ey-ty*ex,v=(nx*rx+ny*ry+nz*rz)/det;
                if(v<0||u+v>1)continue;
                const d=(fx*rx+fy*ry+fz*rz)/det;
                if(d>0&&d<reach)return true;
            }
        }
        return false;
    }

    /**
     * One garment piece against everything under it. Each surface is asked on its own: a vertex under the shirt can
     * still lie nearer the skin, and the nearest surface alone would never mention the shirt. The largest move wins.
     * A bump is a height over the skin, not a surface: a point inside one may be nearer the skin beside it.
     */
    /** A move evened out so it has no steps for the light to catch, and no spikes: each vertex keeps at least what it needed. */
    function soften(I,n,move,needed){
        const need=needed.slice(),sum=new Float32Array(n*3),count=new Uint16Array(n);
        for(let round=0;round<SMOOTH;round++){
            sum.fill(0);count.fill(0);
            for(let t=0;t<I.length;t+=3)for(let e=0;e<3;e++){const a=I[t+e],b=I[t+(e+1)%3];count[a]++;count[b]++;for(let k=0;k<3;k++){sum[a*3+k]+=move[b*3+k];sum[b*3+k]+=move[a*3+k];}}
            for(let v=0;v<n;v++){
                if(!count[v])continue;
                const x=sum[v*3]/count[v],y=sum[v*3+1]/count[v],z=sum[v*3+2]/count[v],m=Math.hypot(x,y,z),keep=m<need[v]&&m>1e-7?need[v]/m:1;
                move[v*3]=x*keep;move[v*3+1]=y*keep;move[v*3+2]=z*keep;
            }
        }
    }

    /**
     * Thin cloth shows the point under it. A shirt is a rounded shell that passes clear over a nipple however close it lies on
     * the breast, and tight cloth bridges the skin's hollows rather than following them, so it keeps that shell and rises
     * where the point's axis meets it: by the point's measured height, on a soft shoulder, as cloth tents over anything.
     */
    function tent(laid,bumps,surfaces,point=.022,shoulder=.045){
        const P=laid.positions,n=P.length/3,hit={d:0,n:null},part=[0,0];
        const axial=(v,b)=>{
            const dx=P[v*3]-b.at[0],dy=P[v*3+1]-b.at[1],dz=P[v*3+2]-b.at[2],along=dx*b.normal[0]+dy*b.normal[1]+dz*b.normal[2];
            part[0]=along;part[1]=Math.hypot(dx-b.normal[0]*along,dy-b.normal[1]*along,dz-b.normal[2]*along);
        };
        for(const b of bumps){
            const clear=[];
            for(let v=0;v<n;v++){
                axial(v,b);
                if(part[0]<-.05||part[0]>.08||part[1]<b.radius||part[1]>b.radius*1.5)continue;
                let least=Infinity;
                for(const s of surfaces)if(s.nearest(P[v*3],P[v*3+1],P[v*3+2],hit))least=Math.min(least,hit.d);
                if(Number.isFinite(least))clear.push(least);
            }
            if(clear.length<4)continue;
            // Hanging well off the breast, a loose cut shows nothing.
            if(clear.sort((x,y)=>x-y)[clear.length>>1]>.03)continue;
            const height=(b.height-.0012)*1.3;
            for(let v=0;v<n;v++){
                axial(v,b);
                if(part[0]<-.03||part[0]>.06||part[1]>=shoulder)continue;
                const q=Math.max(0,1-part[1]/point),soft=1-part[1]/shoulder,k=height*(.7*q*q*(3-2*q)+.3*soft*soft);
                for(let c=0;c<3;c++)P[v*3+c]+=b.normal[c]*k;
            }
        }
    }

    function settlePiece(laid,surfaces,bumps,gap){
        const P=laid.positions,N=laid.normals,n=P.length/3,move=new Float32Array(n*3),size=new Float32Array(n),hit={d:0,n:null};
        let moved=0,deepest=0;
        // Outward winding sign of laid.normals relative to laid.base (handles skirts whose normals may flip).
        const B=laid.base;
        let normSign=0;
        if(N&&B)for(let v=0,lim=Math.min(n,B.length/3);v<lim;v++)normSign+=(P[v*3]-B[v*3])*N[v*3]+(P[v*3+1]-B[v*3+1])*N[v*3+1]+(P[v*3+2]-B[v*3+2])*N[v*3+2]<0?-1:1;
        const nSgn=normSign<0?-1:1;
        for(let v=0;v<n;v++){
            const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
            let most=0;
            for(let s=0;s<surfaces.length;s++){
                // (Far "inside" isn't: that's cloth in a fold or a cleavage reading the other side of it, and pushing would tear it across.
                // Extreme proportions can bury vertices up to ~38mm; allow -0.028 unconditionally and down to -0.038 when normals agree.)
                if(!surfaces[s].nearest(x,y,z,hit)||hit.d>=gap||hit.d<-.038)continue;
                if(hit.d<-.028&&N){
                    const align=(N[v*3]*hit.n[0]+N[v*3+1]*hit.n[1]+N[v*3+2]*hit.n[2])*nSgn;
                    if(align<.15)continue;
                }
                const k=gap-hit.d;
                if(k>most){most=k;move[v*3]=hit.n[0]*k;move[v*3+1]=hit.n[1]*k;move[v*3+2]=hit.n[2]*k;}
                if(hit.d<deepest)deepest=hit.d;
            }
            for(const b of bumps){
                const dx=x-b.at[0],dy=y-b.at[1],dz=z-b.at[2],along=dx*b.normal[0]+dy*b.normal[1]+dz*b.normal[2],r=Math.hypot(dx-b.normal[0]*along,dy-b.normal[1]*along,dz-b.normal[2]*along);
                if(r>=b.radius||along<-.004)continue;
                const q=1-r/b.radius,k=b.height*q*q+gap-along;
                if(k>most){most=k;move[v*3]=b.normal[0]*k;move[v*3+1]=b.normal[1]*k;move[v*3+2]=b.normal[2]*k;}
            }
            if(most>0){size[v]=most;moved++;}
        }
        // The cloth's own peak: its nearest vertex stands right over the point, however far apart the cloth's vertices are.
        // Only ever outward: cloth already clear of the point is not pulled in to it.
        const peaks=[];
        for(const b of bumps){
            let tip=-1,closest=b.radius*.35;
            for(let v=0;v<n;v++){
                const dx=P[v*3]-b.at[0],dy=P[v*3+1]-b.at[1],dz=P[v*3+2]-b.at[2],along=dx*b.normal[0]+dy*b.normal[1]+dz*b.normal[2];
                if(along<-.02||along>.05)continue;
                const r=Math.hypot(dx-b.normal[0]*along,dy-b.normal[1]*along,dz-b.normal[2]*along);
                if(r<closest){closest=r;tip=v;}
            }
            if(tip<0)continue;
            const to=[0,1,2].map(k=>b.at[k]+b.normal[k]*(b.height+gap)-P[tip*3+k]);
            if(to[0]*b.normal[0]+to[1]*b.normal[1]+to[2]*b.normal[2]>0)peaks.push([tip,to]);
        }
        if(!moved&&!peaks.length)return{moved,deepest};
        // Spread through the cloth: each neighbor takes most of the move, so a bump rises from a soft shoulder.
        const I=laid.index;
        // A lift spreads only to cloth it lifts: under a full bust the skin pushes down and back, and passing that on would drive the
        // cloth in front of it through the body. (Outward: the way the piece was laid off the body, when that's known.)
        const M=N,out=normSign;
        const carries=(x,y)=>!out||(move[x*3]*M[y*3]+move[x*3+1]*M[y*3+1]+move[x*3+2]*M[y*3+2])*out>=0;
        for(let round=0;round<ROUNDS;round++)for(let t=0;t<I.length;t+=3){
            const i0=I[t],i1=I[t+1],i2=I[t+2];
            for(let e=0;e<3;e++){
                const a=e===0?i0:e===1?i1:i2,b=e===0?i1:e===1?i2:i0;
                const ka=size[a]*SPREAD;
                if(ka>size[b]&&ka>1e-5&&carries(a,b)){size[b]=ka;move[b*3]=move[a*3]*SPREAD;move[b*3+1]=move[a*3+1]*SPREAD;move[b*3+2]=move[a*3+2]*SPREAD;}
                const kb=size[b]*SPREAD;
                if(kb>size[a]&&kb>1e-5&&carries(b,a)){size[a]=kb;move[a*3]=move[b*3]*SPREAD;move[a*3+1]=move[b*3+1]*SPREAD;move[a*3+2]=move[b*3+2]*SPREAD;}
            }
        }
        soften(I,n,move,size);
        for(const [v,to] of peaks){move[v*3]=to[0];move[v*3+1]=to[1];move[v*3+2]=to[2];}
        for(let i=0;i<P.length;i++)P[i]+=move[i];
        // Post-soften safety clamp: Laplacian smoothing over sharp curves (bust/belly/shoulders) can tilt a move vector
        // tangentially and leave a vertex still inside the underlying surface. Smooth the residual correction first so
        // cloth stays facet-free, then clamp any remaining bare-skin penetration directly outward.
        if(moved){
            const fixM=new Float32Array(n*3),fixS=new Float32Array(n);
            let fixCnt=0;
            for(let v=0;v<n;v++){
                if(!(size[v]>0))continue;
                const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
                let bestK=0,bx=0,by=0,bz=0;
                for(let s=0;s<surfaces.length;s++){
                    if(!surfaces[s].nearest(x,y,z,hit)||hit.d>=gap||hit.d<-.032)continue;
                    const k=gap-hit.d;
                    if(k>bestK){bestK=k;bx=hit.n[0]*k;by=hit.n[1]*k;bz=hit.n[2]*k;}
                }
                if(bestK>0){fixM[v*3]=bx;fixM[v*3+1]=by;fixM[v*3+2]=bz;fixS[v]=bestK;fixCnt++;}
            }
            if(fixCnt){
                soften(I,n,fixM,fixS,2);
                for(let i=0;i<P.length;i++)P[i]+=fixM[i];
                // Bare skin (surfaces[0]) always has the final word if smoothing relaxed a tight bust/shoulder curve back in.
                const bareS=surfaces[0];
                for(let v=0;v<n;v++){
                    if(!(fixS[v]>0))continue;
                    const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
                    if(bareS.nearest(x,y,z,hit)&&hit.d<SKIN_GAP&&hit.d>-.032){
                        const k=SKIN_GAP-hit.d;
                        P[v*3]+=hit.n[0]*k;P[v*3+1]+=hit.n[1]*k;P[v*3+2]+=hit.n[2]*k;
                    }
                }
            }
        }
        return{moved,deepest};
    }

    /**
     * The check the other way round, and the last word on skin. Vertices alone can't see it: a finger or a knuckle is finer than
     * the cloth over it, so skin comes through the middle of a face with every corner of that face outside. Each skin point
     * under a face that lies too close lifts that face, and then no cloth vertex is left inside the skin, whatever moved it.
     */
    function hug(laid,under,bare,gaps,skinNormals,rounds=3){
        const P=laid.positions,I=laid.index,n=P.length/3,hit={d:0,n:null,over:false,face:0},lo=[Infinity,Infinity,Infinity],hi=[-Infinity,-Infinity,-Infinity];
        for(let v=0;v<n;v++)for(let k=0;k<3;k++){lo[k]=Math.min(lo[k],P[v*3+k]);hi[k]=Math.max(hi[k],P[v*3+k]);}
        const near=[];
        for(const [u,S] of under.entries())for(let v=0;v<S.length/3;v++)if(S[v*3]>lo[0]-.02&&S[v*3]<hi[0]+.02&&S[v*3+1]>lo[1]-.02&&S[v*3+1]<hi[1]+.02&&S[v*3+2]>lo[2]-.02&&S[v*3+2]<hi[2]+.02)near.push(S[v*3],S[v*3+1],S[v*3+2],u?gaps[1]:gaps[0],u?.03:.012,u||!skinNormals?0:skinNormals[v*3],u||!skinNormals?0:skinNormals[v*3+1],u||!skinNormals?0:skinNormals[v*3+2]);
        const move=new Float32Array(n*3),size=new Float32Array(n);
        const flips=new Uint8Array(I.length/3).fill(2);
        // Active indices: after round 0, only points that were within reach of the cloth can possibly lift in rounds 1..2.
        let active=null;
        for(let round=0;round<rounds;round++){
            const surface=Surface();addLaid(surface,bare,laid,flips);
            move.fill(0);size.fill(0);
            let lifted=0;
            const nextActive=round===0&&rounds>1?[]:null;
            const len=active?active.length:near.length/8;
            for(let ai=0;ai<len;ai++){
                const i=active?active[ai]:ai*8;
                const gap=near[i+3],reach=near[i+4];
                if(!surface.nearest(near[i],near[i+1],near[i+2],hit))continue;
                if(nextActive&&hit.d>-gap-.015&&hit.d<=reach+.015)nextActive.push(i);
                // (A little past the face is a finger through it; far past is another part of the body in a fold, nothing to lift for. Cloth under cloth reaches further.)
                if(!hit.over||hit.d<=-gap||hit.d>reach)continue;
                // Skin through cloth faces the way the cloth does (a finger under a glove). Skin turned aside (a cleavage, a fold) is only passing behind it.
                if((near[i+5]||near[i+6]||near[i+7])&&near[i+5]*hit.n[0]+near[i+6]*hit.n[1]+near[i+7]*hit.n[2]<.35)continue;
                const k=hit.d+gap,t=hit.face;
                for(let c=0;c<3;c++){const q=I[t+c];if(k>size[q]){size[q]=k;move[q*3]=hit.n[0]*k;move[q*3+1]=hit.n[1]*k;move[q*3+2]=hit.n[2]*k;}}
                lifted++;
            }
            if(nextActive)active=nextActive;
            if(!lifted)break;
            soften(I,n,move,size);
            for(let i=0;i<P.length;i++)P[i]+=move[i];
        }
        for(let v=0;v<n;v++)if(bare.nearest(P[v*3],P[v*3+1],P[v*3+2],hit)&&hit.d<gaps[0]&&hit.d>-.028){const k=gaps[0]-hit.d;P[v*3]+=hit.n[0]*k;P[v*3+1]+=hit.n[1]*k;P[v*3+2]+=hit.n[2]*k;}
        return flips;
    }

    /**
     * The other half of a layer pair. An outer garment's vertices can all clear what's under it while a fold of that cloth
     * rises through the middle of one of its faces, where no vertex looks. So each cloth under a garment is pressed
     * back beneath it, as a coat presses a shirt; only under its faces, and never into the skin.
     */
    function tuck(laid,outer,skin,gap,blockedPts){
        const P=laid.positions,n=P.length/3,hit={d:0,n:null,over:false},under={d:0,n:null},move=new Float32Array(n*3),size=new Float32Array(n);
        let tucked=0,blockedVerts=null;
        for(let v=0;v<n;v++){
            const x=P[v*3],y=P[v*3+1],z=P[v*3+2];
            if(!outer.nearest(x,y,z,hit)||!hit.over||hit.d<-gap)continue;
            const want=hit.d+gap;
            let room=want;
            if(skin.nearest(x,y,z,under)){
                const maxRoom=Math.max(0,under.d-SKIN_GAP);
                if(want>maxRoom+.0005){if(!blockedVerts)blockedVerts=[];blockedVerts.push(v);}
                room=Math.min(room,maxRoom);
            }
            if(room<=0)continue;
            move[v*3]=-hit.n[0]*room;move[v*3+1]=-hit.n[1]*room;move[v*3+2]=-hit.n[2]*room;size[v]=room;tucked++;
        }
        if(tucked){
            soften(laid.index,n,move,size);
            for(let i=0;i<P.length;i++)P[i]+=move[i];
        }
        if(blockedVerts&&blockedPts){
            for(let i=0;i<blockedVerts.length;i++){
                const v3=blockedVerts[i]*3;
                blockedPts.push(P[v3],P[v3+1],P[v3+2]);
            }
        }
        return tucked;
    }

    /** Cached skin surface per `skin.positions` Float32Array (switching outfits on the same body reuses the 19k-tri grid in 0 ms). */
    const skinSurfaceCache=new WeakMap();
    function skinSurface(skin){
        const P=skin.positions,I=skin.index;
        let cached=skinSurfaceCache.get(P);
        if(cached&&cached.index===I)return cached.surface;
        const bare=Surface();
        for(let t=0;t<I.length;t+=3){
            const a=I[t]*3,b=I[t+1]*3,c=I[t+2]*3;
            bare.addCoords(P[a],P[a+1],P[a+2],P[b],P[b+1],P[b+2],P[c],P[c+1],P[c+2],false,t);
        }
        skinSurfaceCache.set(P,{index:I,surface:bare});
        return bare;
    }

    /** Settles `entries` on the finished skin: innermost first, by what each garment is. `bumps`: raised skin details. */
    function settle(entries,skin,triangleNormals,bumps,rankOf,clings,quick=false){
        const bare=skinSurface(skin);
        const beneath=[bare];
        // Vertices at one place in pieces of a garment are stitched: they move together, or a seam opens.
        const stitched=list=>{
            const seen=new Map();
            for(const e of list){const P=e.laid.positions;for(let v=0;v<P.length/3;v++){const k=Math.round(P[v*3]*1e5)+':'+Math.round(P[v*3+1]*1e5)+':'+Math.round(P[v*3+2]*1e5);let spot=seen.get(k);if(!spot)seen.set(k,spot=[]);spot.push([P,v]);}}
            return [...seen.values()].filter(spot=>spot.length>1);
        };
        const sew=(seams)=>{
            for(const spot of seams){
                let best=null,most=-1;
                for(const [P,v] of spot){const [o]=[P.__before];const m=Math.hypot(P[v*3]-o[v*3],P[v*3+1]-o[v*3+1],P[v*3+2]-o[v*3+2]);if(m>most){most=m;best=[P[v*3],P[v*3+1],P[v*3+2]];}}
                for(const [P,v] of spot){P[v*3]=best[0];P[v*3+1]=best[1];P[v*3+2]=best[2];}
            }
        };
        const groups=new Map();
        for(const e of entries){const k=e.garment;if(!groups.has(k))groups.set(k,{layer:e.laid.layer??0,rank:rankOf?rankOf(e):0,list:[]});groups.get(k).list.push(e);}
        const report=[],finished=[],tuckedSet=new Set();
        const order=[...groups.values()].sort((a,b)=>a.rank-b.rank||a.layer-b.layer);
        for(const [turn,group] of order.entries()){
            // Under a coat a point shows through nothing: only what is on top of it tents.
            const over=order.slice(turn+1).flatMap(g=>g.list.map(e=>e.laid)),open=(bumps||[]).filter(b=>!covered(b.at.map((c,k)=>c+b.normal[k]*b.height),b.normal,over,.1));
            let moved=0,deepest=0;
            const seams=group.list.length>1?stitched(group.list):[];
            const flipMap=new Map();
            for(const e of group.list){
                if(seams.length)Object.defineProperty(e.laid.positions,'__before',{value:e.laid.positions.slice(),configurable:true});
                // A hanging skirt is left as it hangs, and a lining stays with its garment: the cloth rig measures both from where they
                // were laid. They still count as surfaces.
                if(e.skirt||e.lining)continue;
                if(open.length&&clings?.(e))tent(e.laid,open,beneath);
                const r=settlePiece(e.laid,beneath,bumps||[],report.length?LAYER_GAP:SKIN_GAP);
                // (`quick`, a catalog picture or Stage 1 preview: skin finer than the cloth's own faces is not looked for.)
                if(!quick)flipMap.set(e,hug(e.laid,[skin.positions,...finished.flatMap(g=>g.list.filter(x=>!x.lining).map(x=>x.laid.positions))],bare,[SKIN_GAP,LAYER_GAP],skin.normals));
                moved+=r.moved;deepest=Math.min(deepest,r.deepest);
            }
            if(seams.length)sew(seams);
            if(triangleNormals)for(const e of group.list)e.laid.normals=triangleNormals(e.laid.positions,e.laid.index);
            // This layer alone, to press what it covers under it (reuse flips from hug when available).
            const needNext=turn+1<order.length||(!quick&&finished.length>0);
            let tucked=0;
            if(needNext){
                const own=Surface();
                for(const e of group.list)addLaid(own,bare,e.laid,flipMap.get(e));
                beneath.push(own);
                const blockedPts=[];
                if(!quick)for(const done of finished)for(const e of done.list){
                    const k=tuck(e.laid,own,bare,TUCK_GAP,blockedPts);
                    if(k>0){tuckedSet.add(e);if(triangleNormals)e.laid.normals=triangleNormals(e.laid.positions,e.laid.index);tucked+=k;}
                }
                // Coherent monotonic layering: if skin prevented inner vertices from retreating under this outer layer,
                // lift this outer layer's faces over those settled inner vertices so neither clips skin nor each other.
                if(blockedPts.length&&beneath.length>1){
                    const clamped=Float32Array.from(blockedPts),empty=new Float32Array(0);
                    for(const e of group.list){
                        if(e.skirt||e.lining)continue;
                        hug(e.laid,[empty,clamped],bare,[SKIN_GAP,LAYER_GAP],null,2);
                        if(triangleNormals)e.laid.normals=triangleNormals(e.laid.positions,e.laid.index);
                    }
                    const refreshed=Surface();
                    for(const e of group.list)addLaid(refreshed,bare,e.laid,flipMap.get(e));
                    beneath[beneath.length-1]=refreshed;
                }
            }
            finished.push(group);
            report.push({garment:group.list[0].garment,moved,deepest,tucked});
        }
        // Tucking is measured against the cloth over it, so skin has the last word once more (only on entries that were actually tucked).
        if(tuckedSet.size){
            const hit={d:0,n:null};
            for(const e of tuckedSet){
                if(e.skirt||e.lining)continue;
                const Q=e.laid.positions;
                for(let v=0;v<Q.length/3;v++)if(bare.nearest(Q[v*3],Q[v*3+1],Q[v*3+2],hit)&&hit.d<SKIN_GAP&&hit.d>-.028){const k=SKIN_GAP-hit.d;Q[v*3]+=hit.n[0]*k;Q[v*3+1]+=hit.n[1]*k;Q[v*3+2]+=hit.n[2]*k;}
                if(triangleNormals)e.laid.normals=triangleNormals(Q,e.laid.index);
            }
        }
        return report;
    }

    /**
     * Skin kept near every opening. Hidden skin spares the drawing under clothes, but at a neckline or an armhole it left a
     * hollow to look straight through; cloth clears the skin now, so what shows there can simply stay.
     */
    function reveal(hidden,shaped,entries,keep,reach=.022){
        const cell=reach,near=new Set(),cellOf=(x,y,z)=>key(Math.floor(x/cell),Math.floor(y/cell),Math.floor(z/cell));
        for(const e of entries){
            // A skirt's top and the bodice's hem are sewn or lap each other, inside the garment: no opening there to see through.
            if(e.skirt)continue;
            const I=e.laid.index,P=e.laid.positions,edges=new Map(),sewn=entries.some(o=>o.garment===e.garment&&o.skirt);
            let low=Infinity,high=-Infinity;
            if(sewn)for(let i=1;i<P.length;i+=3){low=Math.min(low,P[i]);high=Math.max(high,P[i]);}
            for(let t=0;t<I.length;t+=3)for(let k=0;k<3;k++){const a=I[t+k],b=I[t+(k+1)%3],id=a<b?a*4294967296+b:b*4294967296+a;edges.set(id,(edges.get(id)||0)+1);}
            for(const [id,count] of edges){if(count>1)continue;const v=Math.floor(id/4294967296);if(sewn&&P[v*3+1]<(low+high)/2)continue;for(let x=-1;x<=1;x++)for(let y=-1;y<=1;y++)for(let z=-1;z<=1;z++)near.add(cellOf(P[v*3]+x*cell,P[v*3+1]+y*cell,P[v*3+2]+z*cell));}
        }
        for(const v of [...hidden])if(!keep?.has(v)&&near.has(cellOf(shaped[v*3],shaped[v*3+1],shaped[v*3+2])))hidden.delete(v);
    }

    /**
     * Post-build clearance for gear, armor plates, capes, and sewn details built after `settle()`.
     * Flexible parts (capes, carriers, sewn details, seams) push penetrating vertices softly outward;
     * rigid plated armor shifts each connected plate island rigidly outward so bevels stay crisp.
     */
    function clearParts(parts,skin,triangleNormals){
        if(!parts||!parts.length||!skin||!skin.index)return;
        const bare=skinSurface(skin),hit={d:0,n:null};
        const SKIP=/lining|boot|shoe|sneaker|sandal|loafer|sabaton|glove|gauntlet|goggle|lens|visor|buckle|rivet|button|chain|strap|wrap|tie|undersuit|^medieval |^power (armor|helmet)|^great helm|^cyber .*armor/i;
        const RIGID=/plating|plates|breastplate|pauldron|greaves|vambrace|pouches|armor|helmet/i;
        for(const p of parts){
            if(!p||!p.positions||!p.index||!p.index.length||p.rrLining||p.detailAnchors||p.clothDetail)continue;
            const name=p.name||'';
            if(SKIP.test(name))continue;
            const P=p.positions,I=p.index,n=(P.length/3)|0;
            if(RIGID.test(name)&&!/carrier|textile|edges|etching|tooling/i.test(name)){
                // Connected vertex islands (each beveled plate moves rigidly so bevels never wrinkle).
                const parent=new Int32Array(n),used=new Uint8Array(n);
                for(let i=0;i<n;i++)parent[i]=i;
                const find=x=>{while(parent[x]!==x){parent[x]=parent[parent[x]];x=parent[x];}return x;};
                for(let t=0,tl=I.length;t<tl;t+=3){
                    const a=I[t],b=I[t+1],c=I[t+2];
                    used[a]=used[b]=used[c]=1;
                    const ra=find(a),rb=find(b),rc=find(c);
                    if(rb!==ra)parent[rb]=ra;
                    if(rc!==ra)parent[rc]=ra;
                }
                const islands=new Map();
                for(let v=0;v<n;v++){
                    if(!used[v])continue;
                    const r=find(v);
                    let isl=islands.get(r);
                    if(!isl)islands.set(r,isl={verts:[],maxPen:0,nx:0,ny:0,nz:0,cnt:0});
                    isl.verts.push(v);
                    const v3=v*3;
                    if(bare.nearest(P[v3],P[v3+1],P[v3+2],hit)&&hit.d<-.0015&&hit.d>-.034){
                        const pen=-hit.d;
                        if(pen>isl.maxPen)isl.maxPen=pen;
                        isl.nx+=hit.n[0]*pen;isl.ny+=hit.n[1]*pen;isl.nz+=hit.n[2]*pen;isl.cnt++;
                    }
                }
                let shifted=false;
                for(const isl of islands.values()){
                    if(!isl.cnt)continue;
                    const nl=Math.hypot(isl.nx,isl.ny,isl.nz);
                    if(nl<1e-6)continue;
                    const dist=Math.min(.028,isl.maxPen+.0025);
                    const dx=isl.nx/nl*dist,dy=isl.ny/nl*dist,dz=isl.nz/nl*dist;
                    for(let i=0,vl=isl.verts.length;i<vl;i++){
                        const v3=isl.verts[i]*3;
                        P[v3]+=dx;P[v3+1]+=dy;P[v3+2]+=dz;
                    }
                    shifted=true;
                }
                void shifted;
            }else{
                // Flexible parts (Shoulder cape, Poncho, Recon textile carrier, seams, top-stitching, construction details).
                const move=new Float32Array(n*3),size=new Float32Array(n),used=new Uint8Array(n);
                for(let t=0,tl=I.length;t<tl;t++)used[I[t]]=1;
                let moved=0;
                const gap=SKIN_GAP+.0008;
                for(let v=0;v<n;v++){
                    if(!used[v])continue;
                    const v3=v*3;
                    if(!bare.nearest(P[v3],P[v3+1],P[v3+2],hit)||hit.d>=gap||hit.d<-.034)continue;
                    const k=gap-hit.d;
                    move[v3]=hit.n[0]*k;move[v3+1]=hit.n[1]*k;move[v3+2]=hit.n[2]*k;
                    size[v]=k;moved++;
                }
                if(moved){
                    if(/cape|poncho|carrier|cloth/i.test(name)){
                        for(let round=0;round<3;round++)for(let t=0;t<I.length;t+=3){
                            const a=I[t],b=I[t+1],c=I[t+2];
                            const pairs=[[a,b],[b,c],[c,a]];
                            for(let e=0;e<3;e++){
                                const u=pairs[e][0],w=pairs[e][1];
                                const ku=size[u]*.7;if(ku>size[w]&&ku>1e-5){size[w]=ku;move[w*3]=move[u*3]*.7;move[w*3+1]=move[u*3+1]*.7;move[w*3+2]=move[u*3+2]*.7;}
                                const kw=size[w]*.7;if(kw>size[u]&&kw>1e-5){size[u]=kw;move[u*3]=move[w*3]*.7;move[u*3+1]=move[w*3+1]*.7;move[u*3+2]=move[w*3+2]*.7;}
                            }
                        }
                    }
                    for(let i=0;i<P.length;i++)P[i]+=move[i];
                    // Post-clamp so nothing remains inside skin.
                    for(let v=0;v<n;v++){
                        if(!(size[v]>0))continue;
                        const v3=v*3;
                        if(bare.nearest(P[v3],P[v3+1],P[v3+2],hit)&&hit.d<gap&&hit.d>-.034){
                            const k=gap-hit.d;P[v3]+=hit.n[0]*k;P[v3+1]+=hit.n[1]*k;P[v3+2]+=hit.n[2]*k;
                        }
                    }
                    if(triangleNormals&&/cape|poncho|carrier/i.test(name))p.normals=triangleNormals(P,I);
                }
            }
        }
    }

    const api={settle,covered,reveal,clearParts,Surface};root.RRCharacterFit=api;if(typeof module!=='undefined'&&module.exports)module.exports=api;
})(typeof window!=='undefined'?window:globalThis);
