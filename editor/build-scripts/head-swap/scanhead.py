"""Landmarks of a closed scan head (no eyeballs, sealed lips): the eyeball centers, the mouth line, the chin."""
import numpy as np
def obj(f):
    P=[];T=[]
    for line in open(f):
        if line.startswith('v '): P.append([float(x) for x in line.split()[1:4]])
        elif line.startswith('f '):
            a=[int(x.split('/')[0])-1 for x in line.split()[1:]]
            for k in range(1,len(a)-1): T.append([a[0],a[k],a[k+1]])
    return np.array(P),np.array(T)
def vnormals(p,t):
    n=np.zeros_like(p); f=np.cross(p[t[:,1]]-p[t[:,0]],p[t[:,2]]-p[t[:,0]])
    for k in range(3): np.add.at(n,t[:,k],f)
    return n/np.maximum(1e-12,np.linalg.norm(n,axis=1))[:,None]
def concavity(p,t):
    """How far each vertex lies below the mean of its neighbours, along its normal (positive: in a crease)."""
    s=np.zeros_like(p); c=np.zeros(len(p))
    for a,b in ((0,1),(1,2),(2,0)):
        np.add.at(s,t[:,a],p[t[:,b]]); np.add.at(c,t[:,a],1)
    lap=s/np.maximum(1,c)[:,None]-p
    return (lap*vnormals(p,t)).sum(1)
def landmarks(p,t):
    top=p[:,1].max(); front=p[:,2].max()
    tip=np.argmax(np.where(abs(p[:,0])<.004,p[:,2],-9)); nose=p[tip]
    cv=concavity(p,t)
    # Smooth the crease measure over a few rings, so a single noisy vertex never wins.
    for _ in range(3):
        s=np.zeros(len(p)); c=np.zeros(len(p))
        for a,b in ((0,1),(1,2),(2,0)): np.add.at(s,t[:,a],cv[t[:,b]]); np.add.at(c,t[:,a],1)
        cv=.5*cv+.5*s/np.maximum(1,c)
    eyes=[]
    for side in (1,-1):
        m=(side*p[:,0]>.018)&(side*p[:,0]<.05)&(p[:,1]>nose[1]+.01)&(p[:,1]<nose[1]+.06)&(p[:,2]>nose[2]-.045)
        ids=np.where(m)[0]; best=ids[np.argsort(-cv[ids])[:40]]
        fissure=p[best].mean(0)
        # Depth from the closed lid's front at the fissure (the crease itself lies deep in the canthi): the globe's
        # center its radius and the lid behind that.
        near=(abs(p[:,0]-fissure[0])<.004)&(abs(p[:,1]-fissure[1])<.004)
        eyes.append(np.array([fissure[0],fissure[1],p[near,2].max()-.0125]))
    # The mouth line: the deepest crease on the midline below the nose.
    # The mouth line: on the midline profile, the deepest point between the lips (30 to 48 mm under the nose tip).
    mid=p[(abs(p[:,0])<.0025)&(p[:,2]>nose[2]-.05)]; best=None
    for y in np.arange(nose[1]-.030,nose[1]-.048,-.001):
        band=mid[abs(mid[:,1]-y)<.0008]
        if len(band) and (best is None or band[:,2].max()<best[2]): best=np.array([0,y,band[:,2].max()])
    mouth=best
    return dict(nose=nose,eyes=np.array(eyes),mouth=mouth,top=top)
if __name__=='__main__':
    import sys
    for f in sys.argv[1:]:
        p,t=obj(f); L=landmarks(p,t)
        print(f.split('/')[-1], 'nose',L['nose'].round(4),'eyes',L['eyes'].round(4).tolist(),'mouth',L['mouth'].round(4),
              'pupil distance mm',round(float(np.linalg.norm(L['eyes'][0]-L['eyes'][1]))*1000,1))

def eye_caps(p, t, L, crease=None):
    """Each eye's cap (the eyeball's front built into the scan's surface), its rim and the sphere through it.

    In the front view, round the eye's middle, the innermost deep crease in each direction is the lid's edge (the ring
    where lid meets eyeball). The cap is the front surface inside that ring; the sphere is fitted to its inner part.
    """
    def inside_poly(poly, pts):
        # Even-odd rule.
        x, y = pts[:,0], pts[:,1]; res = np.zeros(len(pts), bool); n = len(poly)
        for i in range(n):
            x1, y1 = poly[i]; x2, y2 = poly[(i+1) % n]
            hit = ((y1 > y) != (y2 > y)) & (x < (x2-x1)*(y-y1)/((y2-y1) or 1e-12) + x1)
            res ^= hit
        return res
    cv = concavity(p, t) if crease is None else crease
    out = []
    for e in L['eyes']:
        near = np.where((abs(p[:,0]-e[0]) < .004) & (abs(p[:,1]-e[1]) < .003))[0]
        seed = near[np.argmax(p[near,2])]; o = p[seed]
        region = np.where((abs(p[:,0]-o[0]) < .02) & (abs(p[:,1]-o[1]) < .012) & (p[:,2] > o[2]-.012))[0]
        limit = np.percentile(cv[region], 85)
        deep = region[cv[region] > limit]
        # Ellipse-normalized polar position about the middle (the eye is about twice as wide as tall).
        dx, dy = (p[deep,0]-o[0])/.0155, (p[deep,1]-o[1])/.0075
        rr, ang = np.hypot(dx, dy), np.arctan2(dy, dx)
        ring = []
        for k in range(36):
            a0 = -np.pi + k*np.pi/18
            sel = (ang >= a0) & (ang < a0+np.pi/18) & (rr > .25) & (rr < 1.6)
            if sel.any(): i = np.argmin(np.where(sel, rr, 9)); ring.append(p[deep[i],:2])
        poly = np.array(ring)
        front = np.where((abs(p[:,0]-o[0]) < .022) & (abs(p[:,1]-o[1]) < .014) & (p[:,2] > o[2]-.008))[0]
        cap = front[inside_poly(poly, p[front,:2])]
        # The sphere from the cap's inner part (away from the lids' edges).
        cx, cy = np.array(ring).mean(0)
        inner = cap[((p[cap,0]-cx)/.011)**2 + ((p[cap,1]-cy)/.004)**2 < 1]
        q = p[inner]; A = np.c_[2*q, np.ones(len(q))]; b = (q*q).sum(1)
        sol = np.linalg.lstsq(A, b, rcond=None)[0]; c = sol[:3]; r = float(np.sqrt(sol[3] + c @ c))
        out.append(dict(cap=sorted(int(v) for v in cap), ring=np.array(ring), center=c, radius=r, inner=len(inner)))
    return out


def eye_spheres(p, t, L):
    """Each eye's ball as the scan holds it: the surface flooded from the eye's front within an almond, stopping at the
    lid's crease, and a least-squares sphere through it (11.7 to 12 mm on the average heads)."""
    cv = concavity(p, t)
    nb = [[] for _ in range(len(p))]
    for a, b, c in t:
        nb[a] += [b, c]; nb[b] += [a, c]; nb[c] += [a, b]
    out = []
    for e in L['eyes']:
        near = np.where((abs(p[:,0]-e[0]) < .004) & (abs(p[:,1]-e[1]) < .003))[0]
        seed = int(near[np.argmax(p[near,2])])
        inside = lambda v: ((p[v,0]-e[0])/.0165)**2 + ((p[v,1]-e[1])/.0085)**2 < 1 and p[v,2] > e[2]
        limit = np.percentile(cv[[v for v in range(len(p)) if abs(p[v,0]-e[0]) < .02 and abs(p[v,1]-e[1]) < .012]], 88)
        cap, todo = {seed}, [seed]
        while todo:
            v = todo.pop()
            for w in nb[v]:
                if w in cap or not inside(w) or cv[w] > limit: continue
                cap.add(w); todo.append(w)
        q = p[list(cap)]; A = np.c_[2*q, np.ones(len(q))]; b = (q*q).sum(1)
        sol = np.linalg.lstsq(A, b, rcond=None)[0]; c = sol[:3]
        out.append((c, float(np.sqrt(sol[3] + c @ c))))
    return out

def mouth_curve(p, L, bins=41):
    """The line where the lips meet, across the mouth: for each column, the deepest point of the front surface between
    the lips (in the band about the midline mouth line), and the corners where that crease fades out."""
    m = L['mouth']; front = p[(abs(p[:,1]-m[1]) < .012) & (p[:,2] > m[2]-.012)]
    xs, ys, zs = [], [], []
    for x in np.arange(-.03, .0301, .001):
        col = front[abs(front[:,0]-x) < .0006]
        if len(col) < 4: continue
        # Front-most surface per height in this column, then its deepest dip.
        hs = np.arange(m[1]-.008, m[1]+.008, .0004); prof = []
        for h in hs:
            c = col[abs(col[:,1]-h) < .0003]
            prof.append(c[:,2].max() if len(c) else np.nan)
        prof = np.array(prof)
        if np.isnan(prof).all(): continue
        # Between the upper lip's and the lower lip's most forward points, the deepest: where they meet.
        mid_i = len(hs)//2
        lo_part, hi_part = prof[:mid_i], prof[mid_i:]
        if np.isnan(lo_part).all() or np.isnan(hi_part).all(): continue
        a = int(np.nanargmax(lo_part)); b = mid_i + int(np.nanargmax(hi_part))
        if b - a < 2: continue
        seg = prof[a:b+1]; i = a + int(np.nanargmin(seg))
        depth = min(prof[a], prof[b]) - prof[i]
        xs.append(x); ys.append(hs[i]); zs.append(depth)
    xs, ys, zs = map(np.array, (xs, ys, zs))
    keep = zs > .0006
    corner = float(np.abs(xs[keep]).max())
    return dict(x=xs, y=ys, depth=zs, corner=corner)

def obj_uv(f):
    """The OBJ's texture coordinates and, per triangle corner (triangulated as obj() does), which one it uses."""
    VT=[];TT=[]
    for line in open(f):
        if line.startswith('vt '): VT.append([float(x) for x in line.split()[1:3]])
        elif line.startswith('f '):
            a=[int(x.split('/')[1])-1 for x in line.split()[1:]]
            for k in range(1,len(a)-1): TT.append([a[0],a[k],a[k+1]])
    return np.array(VT),np.array(TT)
