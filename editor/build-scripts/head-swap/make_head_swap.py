"""The human head's data for RRCharacterHeadSwap (editor/src/forge/Character3D/data/head-swap.json): the female, super
average and male base heads on one topology, each in its own frame (origin between the eyes' centres, eye-to-chin
height 1, y up, z toward the viewer), cropped under the chin; the eyes as the head's own closed, painted surface; the lids'
edges; the lips cut open along their crease; the ears; the head's own picture layout.

    python3 editor/build-scripts/head-swap/make_head_swap.py <OBJ folder> [out.json]

The OBJ folder holds "Female Average Head.obj", "Super Average Head.obj" and "Male Average Head.obj" (the base meshes the
owner supplied, kept outside the repository). The output defaults to the editor's data folder."""
import json, sys
import numpy as np
import scanhead
import os
src = sys.argv[1]
out = sys.argv[2] if len(sys.argv) > 2 else os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', '..', 'src', 'forge', 'Character3D', 'data', 'head-swap.json')
names = {'F': 'Female Average Head', 'S': 'Super Average Head', 'M': 'Male Average Head'}
heads = {}
for k, n in names.items():
    p, t = scanhead.obj(f'{src}/{n}.obj'); heads[k] = (p, t)
index = heads['F'][1]
assert all(np.array_equal(index, heads[k][1]) for k in heads)
frames = {}
for k, (p, t) in heads.items():
    L = scanhead.landmarks(p, t); c = L['eyes'].mean(0); tip = L['nose']
    mid = p[(abs(p[:,0]) < .006) & (p[:,2] > tip[2]-.035) & (p[:,1] < L['mouth'][1])]
    unit = c[1] - mid[:,1].min()
    q = (p - c) / unit
    frames[k] = dict(q=q, eyes=(L['eyes'] - c) / unit, unit=unit,
                     radius=float(np.mean([r for _, r in scanhead.eye_spheres(p, t, L)])) / unit)
    print(k, 'eye-to-chin mm', round(unit*1000, 1), 'eye radius mm', round(frames[k]['radius']*unit*1000, 1))
F = frames['F']['q']
# Crop under the chin (a neck to blend into the body's): keep what lies above 1.45 eye-to-chin under the eyes.
keep = (F[:,1] > -1.45)
for k in frames: keep &= frames[k]['q'][:,1] > -1.45
# Which of the scan's points are the eye. The scanner could not read the wet eye: there its surface sinks behind the
# lids (as deep as 10 mm under the lower lid, below where an almond cut put the edge). Per eye: the face's surface over
# the eye, a cubic in x and y fitted to the skin round it; the points more than DEEP behind that, in one piece from the
# eye's middle, are the eye; its edge is then where the lids are.
DEEP = .0018 / frames['F']['unit']
idx_k = index[keep[index].all(1)]
nb_all = [[] for _ in range(len(F))]
for a_, b_, c_ in idx_k:
    nb_all[a_] += [b_, c_]; nb_all[b_] += [a_, c_]; nb_all[c_] += [a_, b_]
deep = np.zeros(len(F), bool)
for e in frames['F']['eyes']:
    x = F[:,0] - e[0]; y = F[:,1] - e[1]; rr = (x/.16)**2 + (y/.095)**2
    front = F[:,2] > e[2] - .03
    cols = lambda x, y: np.stack([np.ones_like(x), x, y, x*x, x*y, y*y, x**3, x*x*y, x*y*y, y**3], 1)
    ann = (rr > 1.15) & (rr < 2.2) & front & keep
    coef = np.linalg.lstsq(cols(x[ann], y[ann]), F[ann,2], rcond=None)[0]
    Z = cols(x, y) @ coef
    cand = (rr < 1) & front & keep & (F[:,2] < Z - DEEP)
    seed = int(np.argmin(np.where(cand, x*x + y*y, np.inf)))
    comp = {seed}; todo = [seed]
    while todo:
        v = todo.pop()
        for w in nb_all[v]:
            if cand[w] and w not in comp: comp.add(w); todo.append(w)
    deep[list(comp)] = True
    print('eye at x', round(float(e[0]), 3), 'points', len(comp), 'of', int(cand.sum()), 'deep')
# The lids' undersides too (upper) and tops (lower): from the eye's edge the scan's lids run forward as a shelf up to
# 4 mm deep before they turn to face the viewer, and an eye edge at the shelf's back put the lashes inside the lid.
# Grown from the eye over neighbouring points that face up or down more than forward, near the eye, so the edge comes
# to the lids' front edges, where the lashes grow.
nF = np.zeros_like(F)
for a_, b_, c_ in idx_k:
    f_ = np.cross(F[b_] - F[a_], F[c_] - F[a_]); nF[a_] += f_; nF[b_] += f_; nF[c_] += f_
nF /= np.linalg.norm(nF, axis=1, keepdims=True) + 1e-12
if nF[deep].mean(0)[2] < 0 and False: nF = -nF
front_sign = 1 if np.median(nF[keep & (F[:,2] > .3), 2]) > 0 else -1
nF *= front_sign
grow = 0
for e in frames['F']['eyes']:
    x = F[:,0] - e[0]; y = F[:,1] - e[1]; near_e = ((x/.17)**2 + (y/.11)**2 < 1) & (F[:,2] > e[2] - .03) & keep
    todo = [v for v in np.where(deep & near_e)[0]]
    while todo:
        v = todo.pop()
        for w in nb_all[v]:
            if not deep[w] and near_e[w] and nF[w, 2] < .5: deep[w] = True; todo.append(w); grow += 1
print('lid shelves made eye', grow, 'points')
cut = deep[index].sum(1) >= 2
# Skin enclosed by the eye (islands) is eye too: whatever skin the rest of the face cannot reach over shared edges.
tri_k = np.where(keep[index].all(1))[0]
edge_t = {}
for t in tri_k:
    a_, b_, c_ = index[t]
    for e_ in ((a_,b_),(b_,c_),(c_,a_)): edge_t.setdefault(tuple(sorted(e_)), []).append(t)
skin_t = set(int(t) for t in tri_k if not cut[t]); start = max(skin_t, key=lambda t: F[index[t], 1].mean())
reach = {start}; todo = [start]
while todo:
    t = todo.pop(); a_, b_, c_ = index[t]
    for e_ in ((a_,b_),(b_,c_),(c_,a_)):
        for u_ in edge_t[tuple(sorted(e_))]:
            if u_ in skin_t and u_ not in reach: reach.add(u_); todo.append(u_)
for t in skin_t - reach: cut[t] = True
print('islands made eye', len(skin_t - reach))
# Painted eyes: nothing is cut. The almond's inner triangles are the eye's own surface (smoothed and painted below), the
# rest the skin; they share the lid's edge, so there is no hole for anything to show through or clip.
tri = index[keep[index].all(1) & ~cut]; eye_tri = index[keep[index].all(1) & cut]
# The skin's own picture layout (the scan's texture coordinates, the same on the three heads), per corner of its triangles.
VT, TT = scanhead.obj_uv(f'{src}/{names["F"]}.obj')
tri_vt = TT[keep[index].all(1) & ~cut]
used_vt = np.unique(tri_vt); vt_remap = np.full(len(VT), -1); vt_remap[used_vt] = np.arange(len(used_vt)); tri_vt = vt_remap[tri_vt]
print('picture layout', len(used_vt), 'coordinates, u %.2f..%.2f v %.2f..%.2f' % (VT[used_vt,0].min(), VT[used_vt,0].max(), VT[used_vt,1].min(), VT[used_vt,1].max()))
used = np.unique(np.r_[tri.ravel(), eye_tri.ravel()]); remap = np.full(len(F), -1); remap[used] = np.arange(len(used)); tri = remap[tri]; eye_tri = remap[eye_tri]
# The openings' rims: boundary edges round each eye.
from collections import Counter
cnt = Counter()
for a, b, c in tri:
    for e in ((a,b),(b,c),(c,a)): cnt[tuple(sorted(e))] += 1
edges = [e for e, n in cnt.items() if n == 1]
rimv = sorted({v for e in edges for v in e})
# Each eye's rim in order, split at its corners into the upper and the lower lid's edge (outer corner first).
# (Traced by the triangles' own directed edges, which run round an opening in order. Taking any unvisited neighbour
# jumped across where two pieces of the jagged cut touch at one point: the edge's points came out of order.)
half = set()
for a_, b_, c_ in tri:
    for x_, y_ in ((a_,b_),(b_,c_),(c_,a_)): half.add((int(x_), int(y_)))
out_of = {}
for x_, y_ in half:
    if (y_, x_) not in half: out_of.setdefault(x_, []).append(y_)
Fpos = F[used]
used_e = set(); loops = []
for v0 in list(out_of):
    for w0 in out_of[v0]:
        if (v0, w0) in used_e: continue
        row = [v0]; a_, b_ = v0, w0
        while (a_, b_) not in used_e:
            used_e.add((a_, b_)); row.append(b_)
            nxt = [c for c in out_of.get(b_, []) if (b_, c) not in used_e]
            if not nxt: break
            if len(nxt) > 1:
                d0 = Fpos[b_,:2] - Fpos[a_,:2]
                turn = lambda c: np.arctan2(np.cross(d0, Fpos[c,:2]-Fpos[b_,:2]), d0 @ (Fpos[c,:2]-Fpos[b_,:2]))
                nxt.sort(key=turn)
            a_, b_ = b_, nxt[0]
        if row[-1] == row[0]: row = row[:-1]
        loops.append(row)
Fq = F[used]
lids = []
for side in (1, -1):
    cand = [l for l in loops if len(l) > 12 and .1 < side*Fq[l,0].mean() < .6 and abs(Fq[l,1].mean()) < .2]
    l = max(cand, key=len); q = Fq[l]; n = len(l)
    a = int(np.argmax(q[:,0]*side)); b = int(np.argmin(q[:,0]*side)); paths = []
    for step in (1, -1):
        row = []; j = a
        while True:
            row.append(int(l[j]))
            if j == b: break
            j = (j + step) % n
        paths.append(row)
    up, low = sorted(paths, key=lambda r: -Fq[r,1].mean())
    lids.append(dict(side=side, upper=up, lower=low))
    print('eye', side, 'upper rim', len(up), 'lower rim', len(low))
# Each opening's edge smoothed into a curve (the cut crossed triangles: a sawtooth), on every head alike.
pos = {k: frames[k]['q'][used].copy() for k in frames}
for L_ in lids:
    ring = L_['upper'] + L_['lower'][-2:0:-1]   # the whole loop, outer corner round to it again
    for _ in range(10):
        for k in pos:
            r_ = pos[k][ring].copy()
            pos[k][ring] = .5*r_ + .25*(np.roll(r_, 1, axis=0) + np.roll(r_, -1, axis=0))
    L_['ring'] = ring
# Each eye's centre and radius, from the lids' middles (the scan's own eye size).
centres = {}
for k, f in frames.items():
    q = pos[k]; centres[k] = []
    for L_ in lids:
        v = q[L_['ring']]; c = (v.max(0) + v.min(0)) / 2; half = np.ptp(v[:,0]) / 2
        mid = v[abs(v[:,0]-c[0]) < half*.45]
        target = f['radius'] + .0005 / f['unit']
        zs = np.linspace(c[2]-.4, c[2]-.05, 1201)   # (a false dip lies at the lids' own depth)
        err = [((np.linalg.norm(mid - [c[0], c[1], z], axis=1) - target)**2).sum() for z in zs]
        c[2] = zs[int(np.argmin(err))]; centres[k].append(c)
# The eyes are fitted when a character is built (RRCharacterHeadSwap), to the lids as they stand: each lid's edge in
# order, and which way the skin runs along it (for the lining's winding).
edge_dir = set()
for a_, b_, c_ in tri:
    for x_, y_ in ((a_,b_),(b_,c_),(c_,a_)): edge_dir.add((x_, y_))
for L_ in lids:
    ring = L_['ring']; n_ = len(ring)
    L_['forward'] = bool(sum((ring[j], ring[(j+1) % n_]) in edge_dir for j in range(n_)) > n_ / 2)
# The eye's surface: the front of an eyeball (the scan's own eye size up and down and in depth, as wide as the opening),
# set so the upper lid's middle rests 0.4 mm in front of it; its points spread evenly over the opening (each at its
# neighbours' mean, the lid's edge held). Where the lid's edge lay behind it (the lower lid, the corners), the edge and
# the skin round it are brought forward to 0.3 mm in front of it, fading out over 2.5 mm. On every head alike.
rim_set = set(v for L_ in lids for v in L_['ring'])
nbr = {}
for a_, b_, c_ in eye_tri:
    for x_, y_ in ((a_,b_),(b_,c_),(c_,a_)): nbr.setdefault(int(x_), set()).add(int(y_)); nbr.setdefault(int(y_), set()).add(int(x_))
skin_v = set(tri.ravel().tolist())
inner = sorted(v for v in nbr if v not in skin_v and v not in rim_set)
side_of = {v: (1 if pos['F'][v,0] > 0 else -1) for v in nbr}
nb_skin = {}
for a_, b_, c_ in tri:
    for x_, y_ in ((a_,b_),(b_,c_),(c_,a_)): nb_skin.setdefault(int(x_), set()).add(int(y_))
inner_a = np.array(inner); W_ = max(len(nbr[v]) for v in inner)
nb_pad = np.array([sorted(nbr[v]) + [v] * (W_ - len(nbr[v])) for v in inner]); nb_cnt = np.array([len(nbr[v]) for v in inner])
self_cnt = W_ - nb_cnt
for k in pos:
    q = pos[k]; R = frames[k]['radius']; mm = .001 / frames[k]['unit']
    for _ in range(3000):
        xy = q[:, :2].copy(); sm = xy[nb_pad].sum(1) - xy[inner_a] * self_cnt[:, None]
        q[inner_a, :2] = sm / nb_cnt[:, None]
    for L_ in lids:
        sd = L_['side']; rv = np.array(L_['ring']); rim = q[rv]
        cx, cy = (rim[:,0].max() + rim[:,0].min()) / 2, (rim[:,1].max() + rim[:,1].min()) / 2; a_ = np.ptp(rim[:,0]) / 2
        rx, ry, rz = max(a_ * 1.05, R), R, R
        rest = lambda x, y: np.sqrt(np.maximum(.02, 1 - ((x-cx)/rx)**2 - ((y-cy)/ry)**2))
        up = q[L_['upper']]; mid = up[abs(up[:,0]-cx) < a_*.3]
        cz = float(np.mean(mid[:,2] - .4*mm - rz*rest(mid[:,0], mid[:,1])))
        dome = lambda x, y: cz + rz*rest(x, y)
        own = np.array([v for v in inner if side_of[v] == sd])
        # Behind the lid's edge everywhere: where the edge is deep (the corners, the lower lid) the eye's front gives way
        # to a surface spanning the edge 0.3 mm behind it (each point its neighbours' mean), the two joined smoothly.
        # The skin never moves.
        zt = q[:,2].copy(); zt[rv] -= .3*mm
        for _ in range(3000): zt[inner_a] = (zt[nb_pad].sum(1) - zt[inner_a] * self_cnt) / nb_cnt
        kk = .4*mm; a1 = dome(q[own,0], q[own,1]); b1 = zt[own]
        q[own, 2] = np.minimum(a1, b1) - kk*np.log1p(np.exp(-abs(a1 - b1)/kk))
        print(k, 'eye', sd, 'opening mm', round(2*a_/mm, 1), 'x', round(np.ptp(rim[:,1])/mm, 1), 'eye set behind its dome up to mm', round(float((a1 - q[own,2]).max())/mm, 2))
# The picture on it (from the female head; the same points on every head): the iris (11.5 mm) in the opening's middle, the
# white round it; and painted shading (vertex colours): a soft shadow under the upper lid, darker toward the lid's edge,
# warmer toward the corners.
IRIS = [0.708, 0.259]; IRIS_R = 0.108
unitF = frames['F']['unit']; iris_u = 0.00575 / unitF
eye_v = sorted(nbr); uv = {}; col = {}
for L_ in lids:
    sd = L_['side']; q = pos['F']; rim = q[L_['ring']]
    cx, cy = (rim[:,0].max() + rim[:,0].min()) / 2, (rim[:,1].max() + rim[:,1].min()) / 2; a_ = np.ptp(rim[:,0]) / 2
    up = q[L_['upper']]
    for v in [v for v in eye_v if side_of[v] == sd]:
        x, y = q[v,0], q[v,1]
        uv[v] = [round(IRIS[0] + (x-cx)/iris_u*IRIS_R*sd, 6), round(IRIS[1] - (y-cy)/iris_u*IRIS_R, 6)]
        d_rim = np.min(np.hypot(rim[:,0]-x, rim[:,1]-y)) * unitF * 1000
        # Under the upper lid: how far below its edge (mm), at this point across.
        j = np.argmin(abs(up[:,0]-x)); below = (up[j,1] - y) * unitF * 1000
        shadow = 0.3 * np.exp(-(max(below, 0) / 1.8) ** 2) if below > -0.5 else 0.3
        edge = 0.25 * np.exp(-(d_rim / 0.7) ** 2)
        corner = max(0, (abs(x-cx)/a_ - 0.72) / 0.28)
        shade = (1 - shadow) * (1 - edge)
        c = np.array([1.0, 1.0, 1.0]) * shade * (1 - 0.15*corner) + np.array([0.12, -0.02, -0.03]) * corner * shade
        # The tear duct at the inner corner (the caruncle): pink and moist, over the last part of the opening.
        if (x - cx) * sd < 0:
            t_ = min(1, max(0, (abs(x-cx)/a_ - 0.78) / 0.14)); t_ = t_*t_*(3-2*t_)
            c = c * (1 - t_) + np.array([0.93, 0.6, 0.58]) * (1 - edge * 0.6) * t_
        col[v] = [round(float(min(1, max(0, t))), 4) for t in c]
print('eye surfaces', len(eye_tri), 'triangles,', len(eye_v), 'points,', len(inner), 'settled')
# The ears (for the hair builder, which leaves them bare): what stands out beyond the skull's sides at ear height,
# found on the female head (the same points on every head).
qF = pos['F']
# (Out to 0.60 for the ear's base and bowl, where the canal is, no further forward than its front: hair grew into it at 0.64.)
ear_v = np.where((abs(qF[:,0]) > .60) & (qF[:,1] > -.58) & (qF[:,1] < .12) & (qF[:,2] > -.9) & (qF[:,2] < -.33))[0]
# And everything within the ear's outline seen from the side, on the head's outer part: its bowl and canal lie close
# to the head (hair grew in them), and the skin the ear covers grows none.
def hull(pts):
    pts = sorted(map(tuple, pts)); lo = []; hi = []
    cr = lambda o, a, b: (a[0]-o[0])*(b[1]-o[1]) - (a[1]-o[1])*(b[0]-o[0])
    for p_ in pts:
        while len(lo) >= 2 and cr(lo[-2], lo[-1], p_) <= 0: lo.pop()
        lo.append(p_)
    for p_ in reversed(pts):
        while len(hi) >= 2 and cr(hi[-2], hi[-1], p_) <= 0: hi.pop()
        hi.append(p_)
    return lo[:-1] + hi[:-1]
def inside(poly, x, y):
    c = False
    for i in range(len(poly)):
        (x1, y1), (x2, y2) = poly[i], poly[i-1]
        if (y1 > y) != (y2 > y) and x < (x2-x1)*(y-y1)/((y2-y1) or 1e-12) + x1: c = not c
    return c
ears = set(ear_v.tolist())
for sd in (1, -1):
    own = [v for v in ear_v if np.sign(qF[v,0]) == sd]
    poly = hull(qF[own][:, [2, 1]])
    for v in np.where((qF[:,0]*sd > .45) & (qF[:,1] > -.62) & (qF[:,1] < .16))[0]:
        if inside(poly, qF[v,2], qF[v,1]): ears.add(int(v))
ear_v = np.array(sorted(ears))
print('ear points', len(ear_v), 'z %.2f..%.2f' % (qF[ear_v,2].min(), qF[ear_v,2].max()))
# The lips opened along their crease. The scan's mouth is closed, its lips joined by a seam of triangles that stretched
# into stitches when the jaw opened, and cutting along its triangles zigzagged. So: the crease as a smooth line (found as
# at runtime, where the lips' front turns into the mouth), and every triangle near the lips' front crossing it split at
# the line itself, each cut point twice, once for each lip. At rest both copies are one place; open, each lip takes its
# own (`lipSide`, +1 upper, -1 lower).
qF = pos['F']; mmF = .001 / frames['F']['unit']
nbr_s = [set() for _ in range(len(qF))]
for a_, b_, c_ in tri: nbr_s[a_] |= {b_, c_}; nbr_s[b_] |= {a_, c_}; nbr_s[c_] |= {a_, b_}
midv = np.where((abs(qF[:,0]) < .04) & (qF[:,1] < -.2) & (qF[:,1] > -.6) & (qF[:,2] > 0))[0]
noseY = qF[midv[np.argmax(qF[midv,2])], 1]
win = np.where((qF[:,1] < noseY - .2) & (qF[:,1] > noseY - .45) & (abs(qF[:,0]) < .32))[0]
deep = [v for v in win if any(qF[v,2] - qF[w,2] > 2.5*mmF and abs(qF[v,1] - qF[w,1]) < 3*mmF for w in nbr_s[v])]
edgeP = qF[deep]
middle = sorted(edgeP[abs(edgeP[:,0]) < .06, 1])
groups = []
for y_ in middle:
    if groups and y_ - groups[-1][-1] < .02: groups[-1].append(y_)
    else: groups.append([y_])
want = noseY - .31
cl = min(groups, key=lambda g: abs(g[-1] - want)); y0 = cl[-1]
band = edgeP[abs(edgeP[:,1] - y0) < .025]
xs = sorted(abs(band[:,0])); half = 0.
for x_ in xs:
    if x_ - half > .03: break
    half = x_
lipb = band[abs(band[:,0]) <= half]
cc = float(((lipb[:,0]**2) * (lipb[:,1] - y0)).sum() / max(1e-9, (lipb[:,0]**4).sum()))
fcut = qF[:,1] - (y0 + cc * qF[:,0]**2)
zl = qF[(abs(qF[:,0]) < .01) & (abs(qF[:,1] - y0) < .01), 2].max()
# (Through the whole mouth, not only its front 6 mm: walls of the scan's mouth deeper in still joined the lips and
# stretched into columns across the open mouth.)
# (The bag's full height: walls of it more than 4 mm off the crease still joined the lips. Short of the corners, which
# stretch as a mouth's do: cut to them, they opened into see-through gaps.)
inR = (abs(qF[:,0]) < half * .9) & (abs(fcut) < .12) & (qF[:,2] > zl - 110*mmF)
print('lips: crease at y %.3f, corners at x %.3f, curve %.3f' % (y0, half, cc))
UVA = list(map(list, VT[used_vt])); newpos = {k: [] for k in pos}; lip_new = []; cutmap = {}; nV = len(qF)
def cutpoint(a_, b_, va, vb):
    key_ = (min(a_, b_), max(a_, b_))
    if key_ not in cutmap:
        fa, fb = fcut[a_], fcut[b_]; t_ = fa / (fa - fb)
        ids = []
        for sd in (1, -1):
            ids.append(nV + len(lip_new)); lip_new.append(sd)
            for k in pos: newpos[k].append(pos[k][a_] + (pos[k][b_] - pos[k][a_]) * t_)
        UVA.append(list(np.array(UVA[va]) + (np.array(UVA[vb]) - np.array(UVA[va])) * t_))
        cutmap[key_] = (ids[0], ids[1], len(UVA) - 1)
    return cutmap[key_]
ntri, ntv = [], []; cut_n = 0
for t_ in range(len(tri)):
    vs = tri[t_]; ts = tri_vt[t_]
    sg = [fcut[v] >= 0 for v in vs]
    if not all(inR[v] for v in vs) or all(sg) or not any(sg):
        ntri.append(list(vs)); ntv.append(list(ts)); continue
    cut_n += 1; up_, upt, lo_, lot = [], [], [], []
    for j in range(3):
        a_, b_ = vs[j], vs[(j+1) % 3]; ta_, tb_ = ts[j], ts[(j+1) % 3]
        (up_ if sg[j] else lo_).append(a_); (upt if sg[j] else lot).append(ta_)
        if sg[j] != sg[(j+1) % 3]:
            U, L, uvi = cutpoint(a_, b_, ta_, tb_)
            up_.append(U); upt.append(uvi); lo_.append(L); lot.append(uvi)
    for poly, polyt in ((up_, upt), (lo_, lot)):
        for j in range(1, len(poly) - 1): ntri.append([poly[0], poly[j], poly[j+1]]); ntv.append([polyt[0], polyt[j], polyt[j+1]])
tri = np.array(ntri); tri_vt = np.array(ntv)
for k in pos:
    if newpos[k]: pos[k] = np.vstack([pos[k], np.array(newpos[k])])
lip_side = np.zeros(len(pos['F']), int)
loose = (abs(qF[:,0]) < half * 1.3) & (abs(fcut) < .12) & (qF[:,2] > zl - 112*mmF)
lip_side[:nV][loose] = np.where(fcut[loose] >= 0, 1, -1)
lip_side[nV:] = lip_new
print('lips: triangles cut', cut_n, 'points added', len(lip_new))
# Fewer triangles: the scan's 20,000-odd skin triangles to about TARGET, every step merging one point into a neighbour
# that stays where it is (so the same points serve all three heads), the cheapest by how far it moves the surface (the
# planes of the triangles round both, Garland and Heckbert's measure, on the three heads' mean), never one that flips a
# triangle. Kept whole: the eyes and the lids' edges, the lips and mouth, the picture's seams, the open edges (the neck,
# the lips' cut). (At 20,000 the head was 13,000 triangles more than MakeHuman's head and RR's head mesh together.)
TARGET = int(os.environ.get('HEAD_TRIANGLES', 12000))
import heapq
nV0 = len(pos['F'])
meanP = (pos['F'] + pos['S'] + pos['M']) / 3
locked = np.zeros(nV0, bool)
for L_ in lids: locked[L_['ring']] = True; locked[L_['upper']] = True; locked[L_['lower']] = True
locked[np.unique(eye_tri)] = True
locked[lip_side != 0] = True
locked[ear_v] = True   # the ears whole (their marks steer the hair, the scalp's paint and worn things over them)
mq = meanP
mouthBox = (abs(mq[:,0]) < half * 1.5) & (abs(mq[:,1] - y0) < .22)
locked[mouthBox] = True
# The neck below the jaw whole too (from 0.95 eye-to-chin down): it is laid onto the body's neck and dips under its
# skin within a few millimetres; across simplified triangles a centimetre wide that dip ran corner to corner, a zigzag
# at the join, and the flat faces shaded in streaks (2026-11-30).
locked[mq[:,1] < -0.95] = True
# The face itself is kept whole (a coarser face showed: jagged lids and lip edges, a patchier skin): only the scalp, the
# back of the head, the ears' backs and the neck, under hair or plain and gently curved, lose points.
FACE_Z = float(os.environ.get('HEAD_FACE_Z', -0.3))
# The whole face kept (the default). HEAD_FACE=features keeps only its features whole (above) and two rings of points
# round the lids, the rest held to the scalp's error bound: 12,000 triangles, but the face came out in flat facets with
# dark patches round the eyes and the bridge of the nose (2026-11-30).
if os.environ.get('HEAD_FACE', 'keep') == 'keep':
    locked[(mq[:,2] > FACE_Z) & (mq[:,1] > -1.2) & (mq[:,1] < 0.75)] = True
else:
    lidset = set()
    for L_ in lids: lidset.update(L_['ring']); lidset.update(L_['upper']); lidset.update(L_['lower'])
    nbr = {}
    for a_, b_, c_ in tri:
        for x_, y_ in ((a_, b_), (b_, c_), (c_, a_)): nbr.setdefault(x_, set()).add(y_); nbr.setdefault(y_, set()).add(x_)
    ring_ = set(lidset)
    for _ in range(2): ring_ |= {w for v in ring_ for w in nbr.get(v, ())}
    locked[list(ring_)] = True
print('kept whole (face):', int(locked.sum()), 'of', nV0, 'points')
vt_of = {}
for t_ in range(len(tri)):
    for j in range(3):
        v = tri[t_][j]; vt_of.setdefault(v, set()).add(tri_vt[t_][j])
for v, ts in vt_of.items():
    if len(ts) > 1: locked[v] = True
from collections import Counter as _C
ecount = _C()
for a_, b_, c_ in tri:
    for e_ in ((a_,b_),(b_,c_),(c_,a_)): ecount[tuple(sorted(e_))] += 1
for (a_, b_), k_ in ecount.items():
    if k_ != 2: locked[a_] = True; locked[b_] = True
faces = [list(f_) for f_ in tri]; fvt = [list(f_) for f_ in tri_vt]; alive = [True] * len(faces)
vfaces = {}
for fi, f_ in enumerate(faces):
    for v in f_: vfaces.setdefault(v, set()).add(fi)
def plane(fi):
    a_, b_, c_ = (mq[v] for v in faces[fi]); n_ = np.cross(b_ - a_, c_ - a_); l_ = np.linalg.norm(n_)
    if l_ < 1e-12: return np.zeros(4)
    n_ = n_ / l_; return np.r_[n_, -n_ @ a_]
Q = {}
for v, fs in vfaces.items():
    q = np.zeros((4, 4))
    for fi in fs: pl = plane(fi); q += np.outer(pl, pl)
    Q[v] = q
def nbrs(v): return {w for fi in vfaces[v] if alive[fi] for w in faces[fi] if w != v}
def cost(a_, b_):
    q = Q[a_] + Q[b_]; h = np.r_[mq[b_], 1.]; return float(h @ q @ h)
heap = []
for v in vfaces:
    if locked[v]: continue
    for w in nbrs(v): heapq.heappush(heap, (cost(v, w), v, w))
alive_n = sum(alive); removed = set()
def try_collapse(a_, b_):
    if a_ in removed or b_ in removed or locked[a_]: return False
    na, nb = nbrs(a_), nbrs(b_)
    if b_ not in na or len(na & nb) != 2: return False
    for fi in vfaces[a_]:
        if not alive[fi] or b_ in faces[fi]: continue
        f_ = faces[fi]; old_n = np.cross(mq[f_[1]] - mq[f_[0]], mq[f_[2]] - mq[f_[0]])
        nf = [b_ if v == a_ else v for v in f_]; new_n = np.cross(mq[nf[1]] - mq[nf[0]], mq[nf[2]] - mq[nf[0]])
        if np.linalg.norm(new_n) < 1e-12 or old_n @ new_n <= 0.3 * np.linalg.norm(old_n) * np.linalg.norm(new_n): return False
    # b's picture place in the chart round a: from a face holding both
    bvt = None
    for fi in vfaces[a_]:
        if alive[fi] and b_ in faces[fi]: bvt = fvt[fi][faces[fi].index(b_)]; break
    for fi in list(vfaces[a_]):
        if not alive[fi]: continue
        if b_ in faces[fi]: alive[fi] = False; continue
        j = faces[fi].index(a_); faces[fi][j] = b_; fvt[fi][j] = bvt; vfaces[b_].add(fi)
    removed.add(a_); Q[b_] = Q[a_] + Q[b_]
    return True
# Never a merge that moves the surface more than MAX_ERR (eye-to-chin units, as Garland and Heckbert's summed measure: 0.008 about a millimetre): with
# the face and ears kept whole the count alone ran on until no merge was allowed, and the back of the head came out in
# flat facets.
MAX_ERR = float(os.environ.get('HEAD_MAX_ERR', 0.008))
alive_count = sum(1 for x in alive if x)
while heap and alive_count > TARGET:
    c_, a_, b_ = heapq.heappop(heap)
    if c_ > MAX_ERR ** 2: break
    if a_ in removed or b_ in removed: continue
    if abs(c_ - cost(a_, b_)) > 1e-12 * max(1., c_): heapq.heappush(heap, (cost(a_, b_), a_, b_)); continue
    if try_collapse(a_, b_):
        alive_count = sum(1 for x in alive if x)
        for w in nbrs(b_):
            if not locked[w] and w not in removed: heapq.heappush(heap, (cost(w, b_), w, b_))
            if not locked[b_]: heapq.heappush(heap, (cost(b_, w), b_, w))
tri = np.array([faces[i] for i in range(len(faces)) if alive[i]]); tri_vt = np.array([fvt[i] for i in range(len(faces)) if alive[i]])
# The points left (in the skin or the eyes), numbered again, and everything that names points with them.
used2 = np.unique(np.r_[tri.ravel(), eye_tri.ravel()]); re2 = np.full(nV0, -1); re2[used2] = np.arange(len(used2))
tri = re2[tri]; eye_tri = re2[eye_tri]
for k in pos: pos[k] = pos[k][used2]
for L_ in lids:
    for key_ in ('ring', 'upper', 'lower'): L_[key_] = re2[np.array(L_[key_])].tolist()
lip_side = lip_side[used2]; ear_v = re2[ear_v]; ear_v = ear_v[ear_v >= 0]
uv = {int(re2[v]): u_ for v, u_ in uv.items()}; col = {int(re2[v]): c_ for v, c_ in col.items()}; eye_v = sorted(uv)
print('fewer triangles: skin', len(tri), 'eyes', len(eye_tri), 'points', len(used2), 'of', nV0)
tri2 = tri
data = dict(lipSide=lip_side.tolist(), ears=ear_v.tolist(), uv=np.array(UVA).round(6).ravel().tolist(), uvIndex=tri_vt.ravel().tolist(), index=tri.ravel().tolist(), eyeIndex=eye_tri.ravel().tolist(), eyeUV={str(v): uv[v] for v in eye_v}, eyeColor={str(v): col[v] for v in eye_v}, heads={}, lids=lids)
for k, f in frames.items():
    q = pos[k]
    eyes = [dict(center=c.round(6).tolist()) for c in centres[k]]
    data['heads'][k] = dict(positions=q.round(6).ravel().tolist(), eyes=eyes, eyeRadius=round(f['radius'], 6), unit=round(f['unit'], 6))
    print(k, 'vertices', len(q), 'eye centres', [e['center'] for e in eyes])
tri = tri2
data['triangles'] = len(tri); data['note'] = 'Female, super average and male base heads on one topology (RRCharacterHeadSwap).'
json.dump(data, open(out, 'w'))
print('wrote', out, len(tri), 'triangles')
