# A mid-engine Italian-style supercar (Ferrari-inspired proportions, no badges or names), laid out for GTA V
# vehicle modding: metres, real size, separate parts named the way the game expects, each pivoting at its origin.
#
#   blender -b --factory-startup -P tools/blender/supercar.py -- blend=out.blend glb=out.glb [front=+y]
#   blender -b out.blend -P tools/blender/supercar.py -- render=/tmp/car [views=q3f,side,q3r,front,rear,top]
#
# Size: 4.50 m long, 1.95 m wide, 1.22 m tall; wheels 0.68 m x 0.28 m at Y = -1.35 / +1.35.
# Front faces -Y and up is +Z (front=+y turns the car round). The driver's side (door_dside_f, wheel_lf) is the
# car's left: +X while it faces -Y.
#
# Parts: chassis (body, cabin, interior, wheel wells, calipers; every other part is its child), door_dside_f,
# door_pside_f (with mirrors; origin on the hinge), bonnet (hinge at its rear edge), boot (the engine cover,
# hinge at its front edge), bumper_f, bumper_r, headlight_l/r, taillight_l/r, windscreen, windscreen_r,
# window_lf, window_rf, wheel_lf/rf/lr/rr (origin on the axle), chassis_collision (a convex hull, hidden).
#
# The body is one lofted surface: cross-sections built from 8 control points (rocker, side, shoulder, fender
# crown, bonnet valley, centre line) whose positions follow a table along the car. Panels, glass, lamps and the
# wheel arches are cut out of that surface by masks; a cut edge is snapped onto the mask's contour, so the shut
# lines, arches and lamp outlines are smooth curves, with a 4 mm gap between panels over a dark inner shell.
# Nothing has rotation or scale; geometry is mirrored in X by construction (both halves are generated).
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OPT = dict(a.split('=', 1) for a in argv if '=' in a)


# ------------------------------------------------------------------------------------------------ helpers

def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def smooth(a, b, x):
    t = clamp((x - a) / (b - a))
    return t * t * (3 - 2 * t)


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


def pchip(xs, ys):
    """monotone cubic through (xs, ys): no overshoot between keyframes"""
    n = len(xs)
    h = [xs[i + 1] - xs[i] for i in range(n - 1)]
    d = [(ys[i + 1] - ys[i]) / h[i] for i in range(n - 1)]
    m = [0.0] * n
    m[0], m[-1] = d[0], d[-1]
    for i in range(1, n - 1):
        if d[i - 1] * d[i] <= 0:
            m[i] = 0.0
        else:
            w1, w2 = 2 * h[i] + h[i - 1], h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])

    def f(x):
        if x <= xs[0]:
            return ys[0]
        if x >= xs[-1]:
            return ys[-1]
        i = 0
        while xs[i + 1] < x:
            i += 1
        t = (x - xs[i]) / h[i]
        t2, t3 = t * t, t * t * t
        return ((2 * t3 - 3 * t2 + 1) * ys[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
                + (-2 * t3 + 3 * t2) * ys[i + 1] + (t3 - t2) * h[i] * m[i + 1])
    return f


def catmull(p0, p1, p2, p3, t):
    """centripetal Catmull-Rom between p1 and p2 (2D)"""
    def tj(ti, a, b):
        return ti + max(math.dist(a, b), 1e-6) ** 0.5
    t0 = 0.0; t1 = tj(t0, p0, p1); t2 = tj(t1, p1, p2); t3 = tj(t2, p2, p3)
    t = t1 + (t2 - t1) * t

    def L(a, b, ta, tb):
        return tuple(((tb - t) * a[i] + (t - ta) * b[i]) / (tb - ta) for i in range(2))
    A1, A2, A3 = L(p0, p1, t0, t1), L(p1, p2, t1, t2), L(p2, p3, t2, t3)
    B1, B2 = L(A1, A2, t0, t2), L(A2, A3, t1, t3)
    return L(B1, B2, t1, t2)


# ------------------------------------------------------------------------------------------------ materials

MATS = {}
MAT_DEFS = {
    # name: (hex, roughness, metallic, extra)
    'paint': (0xc40c0c, 0.16, 0.0, {'coat': 1.0}),                # rosso
    'black_gloss': (0x0b0b0c, 0.18, 0.0, {'coat': 0.6}),
    'black_matte': (0x111113, 0.72, 0.0, {}),
    'carbon': (0x1a1b1e, 0.28, 0.25, {'coat': 1.0}),
    'inner': (0x0a0a0b, 0.9, 0.0, {}),
    'glass': (0x141a20, 0.02, 0.0, {'alpha': 0.32}),
    'lens': (0x9aa6b0, 0.04, 0.6, {'emit': (0xd8e6ff, 0.25)}),
    'lamp_housing': (0x1c1e22, 0.25, 0.7, {}),
    'tail': (0x8a0606, 0.08, 0.0, {'emit': (0xff1a10, 0.5)}),
    'chrome': (0xe2e4e8, 0.06, 1.0, {}),
    'rim': (0x9ea3aa, 0.24, 1.0, {}),
    'hub': (0x2a2c30, 0.3, 1.0, {}),
    'tire': (0x141414, 0.86, 0.0, {}),
    'disc': (0x5c5e62, 0.42, 0.85, {}),
    'caliper': (0xf0bd00, 0.3, 0.0, {'coat': 0.8}),
    'leather': (0x1b1a1a, 0.55, 0.0, {}),
    'leather_red': (0x7a1010, 0.55, 0.0, {}),
}


def material(name):
    if name in MATS:
        return MATS[name]
    hexc, rough, metal, extra = MAT_DEFS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if 'coat' in extra:
        for k, v in (('Coat Weight', extra['coat']), ('Coat Roughness', 0.03)):
            if k in p.inputs:
                p.inputs[k].default_value = v
    if 'emit' in extra:
        c, s = extra['emit']
        if 'Emission Color' in p.inputs:
            p.inputs['Emission Color'].default_value = srgb(c)
            p.inputs['Emission Strength'].default_value = s
    if 'alpha' in extra:
        p.inputs['Alpha'].default_value = extra['alpha']
        for attr, val in (('surface_render_method', 'BLENDED'), ('blend_method', 'BLEND')):
            try:
                setattr(m, attr, val)
            except (AttributeError, TypeError):
                pass
    m.diffuse_color = srgb(hexc)[:3] + [extra.get('alpha', 1.0)]
    MATS[name] = m
    return m


# ------------------------------------------------------------------------------------------------ mesh making

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0


def make(name, verts, faces, mats, fmat=None, sharp=40, flat=False):
    """mats: material names; fmat: per-face material index"""
    me = bpy.data.meshes.new(name)
    me.from_pydata([Vector(v) for v in verts], [], faces)
    me.validate()
    for m in mats:
        me.materials.append(material(m))
    if fmat:
        for poly, i in zip(me.polygons, fmat):
            poly.material_index = i
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.dissolve_degenerate(bm, edges=bm.edges, dist=1e-6)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = not flat
    if not flat:
        try:
            me.set_sharp_from_angle(angle=math.radians(sharp))
        except AttributeError:
            pass
    return ob


def recalc(ob):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()
    return ob


def join(objs, name):
    objs = [o for o in objs if o is not None]
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    ob = bpy.context.view_layer.objects.active
    ob.name = name; ob.data.name = name
    return ob


def set_origin(ob, pt):
    pt = Vector(pt)
    ob.data.transform(Matrix.Translation(-pt))
    ob.location = pt


def box(name, c, s, mat_name, rot=None):
    """an axis-aligned (or rotated about X by rot radians) box, centre c, half sizes s"""
    vs = []
    for z in (-1, 1):
        for y in (-1, 1):
            for x in (-1, 1):
                v = Vector((x * s[0], y * s[1], z * s[2]))
                if rot:
                    v = Matrix.Rotation(rot, 3, 'X') @ v
                vs.append(tuple(Vector(c) + v))
    fs = [(0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4), (2, 6, 7, 3), (0, 4, 6, 2), (1, 3, 7, 5)]
    return recalc(make(name, vs, fs, [mat_name], flat=True))


def lathe(name, prof, mat_name, seg=64, axis='X', center=(0, 0, 0), closed=True, sharp=40, mirror=False):
    """revolve a profile [(r, a)] (r: radius, a: position along the axis) round the X or Y axis"""
    n = len(prof)
    vs, fs = [], []
    for i in range(seg):
        ph = 2 * math.pi * i / seg
        c, s = math.cos(ph), math.sin(ph)
        for r, a in prof:
            if axis == 'X':
                v = ((-a if mirror else a), r * c, r * s)
            else:
                v = (r * c, a, r * s)
            vs.append(tuple(center[k] + v[k] for k in range(3)))
    span = n if closed else n - 1
    for i in range(seg):
        i2 = (i + 1) % seg
        for k in range(span):
            k2 = (k + 1) % n
            fs.append((i * n + k, i * n + k2, i2 * n + k2, i2 * n + k))
    return recalc(make(name, vs, fs, [mat_name], sharp=sharp))


def tube(name, pts, rad, mat_name, n=12):
    """a closed tube along pts with a round section"""
    rings = []
    for i, p in enumerate(pts):
        p = Vector(p)
        a = Vector(pts[max(i - 1, 0)]); b = Vector(pts[min(i + 1, len(pts) - 1)])
        t = (b - a).normalized()
        u = t.orthogonal().normalized(); w = t.cross(u)
        rings.append([tuple(p + (u * math.cos(2 * math.pi * k / n) + w * math.sin(2 * math.pi * k / n)) * rad)
                      for k in range(n)])
    vs = [v for r in rings for v in r]
    fs = []
    for a in range(len(rings) - 1):
        for k in range(n):
            k2 = (k + 1) % n
            fs.append((a * n + k, a * n + k2, (a + 1) * n + k2, (a + 1) * n + k))
    for idx, ring in ((0, rings[0]), (len(rings) - 1, rings[-1])):
        c = len(vs); vs.append(tuple(sum(p[i] for p in ring) / n for i in range(3)))
        for k in range(n):
            fs.append((c, idx * n + k, idx * n + (k + 1) % n))
    return recalc(make(name, vs, fs, [mat_name]))


def ellipsoid(name, c, r, mat_name, n=20):
    vs, fs = [], []
    rows = n // 2
    for j in range(1, rows):
        th = math.pi * j / rows
        for k in range(n):
            ph = 2 * math.pi * k / n
            vs.append((c[0] + r[0] * math.sin(th) * math.cos(ph), c[1] + r[1] * math.sin(th) * math.sin(ph),
                       c[2] + r[2] * math.cos(th)))
    for j in range(rows - 2):
        for k in range(n):
            k2 = (k + 1) % n
            fs.append((j * n + k, j * n + k2, (j + 1) * n + k2, (j + 1) * n + k))
    top = len(vs); vs.append((c[0], c[1], c[2] + r[2]))
    bot = len(vs); vs.append((c[0], c[1], c[2] - r[2]))
    for k in range(n):
        fs.append((top, k, (k + 1) % n))
        last = (rows - 2) * n
        fs.append((bot, last + (k + 1) % n, last + k))
    return recalc(make(name, vs, fs, [mat_name]))


# ------------------------------------------------------------------------------------------------ the body

L2 = 2.25                       # half length
WY, WZ, WR = 1.35, 0.343, 0.395  # wheel centres at y = -/+WY, z = WZ; arch radius
WX = 0.80                       # wheel centre |x|

#        y      W      B      Zw     S      Fw     Fz     Hz
KF = [(-2.25, 0.84, 0.21, 0.30, 0.40, 0.72, 0.42, 0.40),
      (-2.10, 0.92, 0.135, 0.33, 0.50, 0.79, 0.55, 0.46),
      (-1.85, 0.955, 0.115, 0.40, 0.64, 0.81, 0.70, 0.55),
      (-1.55, 0.965, 0.115, 0.46, 0.715, 0.815, 0.78, 0.615),
      (-1.35, 0.968, 0.115, 0.48, 0.73, 0.815, 0.80, 0.66),
      (-1.10, 0.958, 0.115, 0.48, 0.735, 0.80, 0.79, 0.75),
      (-0.85, 0.935, 0.115, 0.47, 0.74, 0.78, 0.775, 0.785),
      (-0.40, 0.925, 0.115, 0.45, 0.755, 0.77, 0.78, 0.80),
      (0.10, 0.935, 0.115, 0.46, 0.785, 0.79, 0.81, 0.81),
      (0.60, 0.965, 0.12, 0.50, 0.835, 0.83, 0.875, 0.835),
      (1.00, 0.975, 0.12, 0.53, 0.865, 0.85, 0.915, 0.855),
      (1.35, 0.975, 0.125, 0.55, 0.88, 0.85, 0.93, 0.87),
      (1.75, 0.965, 0.15, 0.58, 0.89, 0.84, 0.925, 0.885),
      (2.05, 0.93, 0.21, 0.62, 0.895, 0.81, 0.915, 0.90),
      (2.25, 0.88, 0.27, 0.64, 0.895, 0.78, 0.905, 0.905)]
KEYS = ['W', 'B', 'Zw', 'S', 'Fw', 'Fz', 'Hz']
_IP = {k: pchip([r[0] for r in KF], [r[i + 1] for r in KF]) for i, k in enumerate(KEYS)}


def prm(y):
    return {k: f(y) for k, f in _IP.items()}


SEG_COUNTS = [7, 4, 6, 7, 6, 6, 9]
NH = sum(SEG_COUNTS)            # half-ring segments (bottom centre -> top centre)


def half_section(y):
    q = prm(y)
    W, B, Zw, S, Fw, Fz, Hz = (q[k] for k in KEYS)
    ctrl = [(0.0, B), (W - 0.10, B), (W - 0.016, B + 0.085), (W, Zw), (W - 0.028, S), (Fw, Fz),
            (Fw - 0.17, Hz + (Fz - Hz) * 0.3), (0.0, Hz)]
    ext = [(-ctrl[1][0], ctrl[1][1])] + ctrl + [(-ctrl[-2][0], ctrl[-2][1])]
    pts = []
    for i, n in enumerate(SEG_COUNTS):
        for s in range(n):
            pts.append(catmull(ext[i], ext[i + 1], ext[i + 2], ext[i + 3], s / n))
    pts.append(ctrl[-1])
    return pts


def end_round(y):
    """plan-view rounding of the nose and the tail: x is scaled by this"""
    rf, pf = 0.42, 2.3
    rr, pr = 0.22, 2.6
    d = max((-L2 + rf) - y, 0.0) / rf
    e = max(y - (L2 - rr), 0.0) / rr
    f = (1 - min(d, 1) ** pf) ** (1 / pf)
    g = (1 - min(e, 1) ** pr) ** (1 / pr)
    return f * g


def body_ys(rows):
    out = []
    for j in range(rows + 1):
        t = j / rows
        # denser near both ends where the surface turns fastest
        u = 0.72 * t + 0.28 * (1 - math.cos(math.pi * t)) / 2
        u = 0.5 + (u - 0.5)
        w = (1 - math.cos(math.pi * t)) / 2
        out.append(-L2 + 2 * L2 * (0.65 * t + 0.35 * w))
    return out


def two_tone(G, name, keep, dark, mats, offset=None):
    """keep split by dark(p) > 0 into a paint piece and a dark piece, joined"""
    a = G.build(name, lambda p, q: keep(p, q) and dark(p) <= 0, [mats[0]], offset=offset)
    b = G.build(name + '_dk', lambda p, q: keep(p, q) and dark(p) > 0, [mats[1]], offset=offset)
    return join([o for o in (a, b) if o], name)


class Grid:
    """a surface sampled on a (rows x cols) grid; cols may wrap. Objects are cut from it by masks."""

    def __init__(self, P, Q, wrap, outward):
        self.P, self.Q, self.wrap = P, Q, wrap
        self.R, self.C = len(P), len(P[0])
        self.N = [[self._normal(j, k, outward) for k in range(self.C)] for j in range(self.R)]
        # the grid's winding gives every normal the same handedness; orient it all by one well-behaved point
        j, k = self.R // 2, self.C // 4
        sg = -1 if Vector(self.N[j][k]).dot(Vector(outward(self.P[j][k]))) < 0 else 1
        self.N = [[tuple(c * sg for c in n) if n else tuple(Vector(outward(self.P[jj][kk])).normalized())
                   for kk, n in enumerate(row)] for jj, row in enumerate(self.N)]
        # winding: make the quad (j,k),(j+1,k),(j+1,k+1),(j,k+1) face outward
        j, k = self.R // 2, self.C // 4
        a, b, c = (Vector(self.P[j][k]), Vector(self.P[j + 1][k]), Vector(self.P[j][k + 1]))
        n = (b - a).cross(c - a)
        self.flip = n.dot(Vector(self.N[j][k])) < 0

    def _nb(self, j, k):
        if self.wrap:
            return j, k % self.C
        return j, clamp(k, 0, self.C - 1)

    def _normal(self, j, k, outward):
        P = self.P
        ja, jb = max(j - 1, 0), min(j + 1, self.R - 1)
        ka, kb = (k - 1) % self.C if self.wrap else max(k - 1, 0), (k + 1) % self.C if self.wrap else min(k + 1, self.C - 1)
        du = Vector(P[jb][k]) - Vector(P[ja][k])
        dv = Vector(P[j][kb]) - Vector(P[j][ka])
        n = du.cross(dv)
        o = Vector(outward(P[j][k]))
        if n.length < 1e-7:
            return None
        n.normalize()
        return tuple(n)

    def build(self, name, keep, mats, fmat=None, offset=None, reverse=False, sharp=40):
        R, C = self.R, self.C
        P, Q = self.P, self.Q
        inside = [[keep(P[j][k], Q[j][k]) for k in range(C)] for j in range(R)]

        def lerp(a, b, f):
            return tuple(a[i] + (b[i] - a[i]) * f for i in range(len(a)))

        def snapped(j, k):
            hits = []
            for dj, dk in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
                j2, k2 = j + dj, k + dk
                if not (0 <= j2 < R):
                    continue
                if self.wrap:
                    k2 %= C
                elif not (0 <= k2 < C):
                    continue
                if not inside[j2][k2]:
                    continue
                lo, hi = 0.0, 1.0
                for _ in range(16):
                    mid = (lo + hi) / 2
                    if keep(lerp(P[j][k], P[j2][k2], mid), lerp(Q[j][k], Q[j2][k2], mid)):
                        hi = mid
                    else:
                        lo = mid
                w = 1.0 if dj == 0 or dk == 0 else 0.5
                hits.append((lerp(P[j][k], P[j2][k2], hi), lerp(Q[j][k], Q[j2][k2], hi), w))
            if not hits:
                return P[j][k], Q[j][k]
            o = P[j][k]
            best = min(hits, key=lambda h: math.dist(h[0], o))
            near = [h for h in hits if math.dist(h[0], o) < math.dist(best[0], o) * 1.35 + 1e-6]
            ws = sum(h[2] for h in near)
            p = tuple(sum(h[0][i] * h[2] for h in near) / ws for i in range(3))
            q = tuple(sum(h[1][i] * h[2] for h in near) / ws for i in range(len(Q[j][k])))
            return p, q

        verts, faces, fm, index = [], [], [], {}

        def vi(j, k):
            if self.wrap:
                k %= C
            key = (j, k)
            if key not in index:
                index[key] = len(verts)
                p, q = (P[j][k], Q[j][k]) if inside[j][k] else snapped(j, k)
                if offset:
                    o = offset(p, q)
                    n = self.N[j][k]
                    p = tuple(p[i] + n[i] * o for i in range(3))
                verts.append(p)
            return index[key]

        span = C if self.wrap else C - 1
        for j in range(R - 1):
            for k in range(span):
                k2 = (k + 1) % C if self.wrap else k + 1
                c = [inside[j][k], inside[j + 1][k], inside[j + 1][k2], inside[j][k2]]
                if not any(c):
                    continue
                f = [vi(j, k), vi(j + 1, k), vi(j + 1, k2), vi(j, k2)]
                if self.flip != reverse:
                    f.reverse()
                faces.append(tuple(f))
                if fmat:
                    pc = tuple(sum(P[a][b][i] for a, b in ((j, k), (j + 1, k), (j + 1, k2), (j, k2))) / 4
                               for i in range(3))
                    fm.append(fmat(pc))
        if not faces:
            return None
        return make(name, verts, faces, mats, fmat=fm if fmat else None, sharp=sharp)


def body_grid(rows, step=1):
    ys = body_ys(rows)
    P, Q = [], []
    for y in ys:
        f = end_round(y)
        h = half_section(y)
        ring = [(x * f, y, z) for x, z in h] + [(-x * f, y, z) for x, z in reversed(h[1:-1])]
        ring = ring[::step]
        P.append(ring)
        Q.append([(y, i / len(ring)) for i in range(len(ring))])

    def outward(p):
        q = prm(p[1])
        zc = (q['B'] + q['Hz']) / 2
        v = Vector((p[0], 0.0, p[2] - zc))
        if p[1] < -L2 + 0.45:
            v.y = -(-L2 + 0.45 - p[1]) * 3
        if p[1] > L2 - 0.25:
            v.y = (p[1] - (L2 - 0.25)) * 3
        return tuple(v)
    return Grid(P, Q, True, outward)


# ---------------------------------------------------------------- regions (slack in metres: > 0 inside)

def ax(p):
    return abs(p[0])


def arch(p):
    """the wheel openings"""
    wy = -WY if p[1] < 0 else WY
    a = ax(p)
    side = max(min(a - 0.47, WZ - p[2]), a - 0.74)     # the floor under the wheel, or the flank; never the bonnet
    return min(WR - math.hypot(p[1] - wy, p[2] - WZ), side)


def surf_top(x, y):
    """height of the body's upper surface at (x, y)"""
    f = max(end_round(y), 1e-3)
    h = half_section(y)
    top = h[sum(SEG_COUNTS[:3]):]          # from the widest point up to the centre line
    a = abs(x) / f
    best = None
    for (x0, z0), (x1, z1) in zip(top, top[1:]):
        if min(x0, x1) <= a <= max(x0, x1) and x0 != x1:
            z = z0 + (z1 - z0) * (a - x0) / (x1 - x0)
            best = z if best is None else max(best, z)
    return best if best is not None else top[0][1]


def cabin_open(p):
    y = p[1]
    q = prm(y)
    return min(y + 0.84, 0.95 - y, canopy_a(y) - 0.05 - ax(p), p[2] - (q['B'] + q['Hz']) / 2)


def headlamp(p):
    a = ax(p)
    yc = -2.03 + 0.27 * smooth(0.44, 0.93, a) ** 1.2
    hw = 0.05 + 0.025 * smooth(0.5, 0.85, a)
    return min(hw - abs(p[1] - yc), a - 0.46, 0.93 - a, p[2] - 0.38)


def taillamp(p):
    if p[1] < 1.95:
        return -1.0
    a = ax(p)
    best = -1.0
    for cx, cz in ((0.58, 0.76), (0.78, 0.75)):
        best = max(best, 0.07 - math.hypot(a - cx, p[2] - cz))
    return best


def bonnet(p):
    y, a = p[1], ax(p)
    q = prm(y)
    return min(y - (-2.04 + 0.13 * (a / 0.62) ** 2), -1.0 - y, (q['Fw'] - 0.15) - a, p[2] - 0.45)


def boot(p):
    y, a = p[1], ax(p)
    q = prm(y)
    return min(y - 1.30, 2.05 - 0.04 * (a / 0.6) ** 2 - y, (q['Fw'] - 0.16) - a, p[2] - 0.6)


def door(p):
    y, z = p[1], p[2]
    q = prm(y)
    yr = 0.36 - 0.34 * clamp((z - 0.25) / 0.55)
    return min(z - (q['B'] + 0.13), (q['S'] - 0.022) - z, y - (-0.90 + 0.05 * (z - 0.3)), yr - y, ax(p) - 0.55)


def bumper_f(p):
    a = ax(p)
    return min(-1.775 - 0.05 * (a / 0.95) ** 3 - p[1], 0.50 - p[2])


def bumper_r(p):
    return min(p[1] - 1.98, 0.70 - p[2])


def intake(p):
    """the scoop in each flank, behind the door"""
    e = math.hypot((p[1] - 0.64) / 0.30, (p[2] - 0.50) / 0.15)
    return min(0.15 * (1 - e), ax(p) - 0.6)


PANELS = [bonnet, boot, door, bumper_f, bumper_r]
CUTS = [arch, headlamp, taillamp]
GAP = 0.002


def outside_all(p, regions, m):
    return all(r(p) <= m for r in regions)


# ------------------------------------------------------------------------------------------------ canopy

#          y      a     ztop
CK = [(-0.98, 0.74, 0.79), (-0.70, 0.735, 0.95), (-0.40, 0.72, 1.10), (-0.20, 0.71, 1.175),
      (0.10, 0.70, 1.22), (0.40, 0.70, 1.21), (0.70, 0.72, 1.13), (1.00, 0.75, 1.01), (1.30, 0.79, 0.90)]
_ca = pchip([r[0] for r in CK], [r[1] for r in CK])
_ct = pchip([r[0] for r in CK], [r[2] for r in CK])


def canopy_a(y):
    return _ca(y)


def canopy_grid(rows=72, cols=64):
    P, Q = [], []
    for j in range(rows + 1):
        y = CK[0][0] + (CK[-1][0] - CK[0][0]) * j / rows
        a, zt = _ca(y), _ct(y)
        z0 = prm(y)['Hz'] - 0.03
        b = max(zt - z0, 0.01)
        n = 2.7 + 0.5 * smooth(0.4, 1.3, y)
        row, qrow = [], []
        for k in range(cols + 1):
            u = -1 + 2 * k / cols
            th = u * math.pi / 2
            s, c = math.sin(th), math.cos(th)
            x = a * math.copysign(abs(s) ** (2 / n), s)
            z = z0 + b * abs(c) ** (2 / n)
            row.append((x, y, z)); qrow.append((y, u))
        P.append(row); Q.append(qrow)

    def outward(p):
        return (p[0], 0.0, p[2] - (prm(p[1])['Hz'] - 0.1))
    return Grid(P, Q, False, outward)


def windscreen(q, m):
    y, u = q
    return min(-0.25 - 0.06 * u * u - y, 0.50 - abs(u), y + 0.93) * 1.0 - m


def side_window(q, m):
    y, u = q
    t = clamp((abs(u) - 0.56) / 0.37)
    ya = -0.27 - 0.52 * t
    yr = 0.42 + 0.16 * t
    return min((abs(u) - 0.56) * 0.6, (0.93 - abs(u)) * 0.6, y - ya, yr - y) - m


def rear_window(q, m):
    y, u = q
    return min((0.40 - abs(u)) * 0.6, y - 0.52, 0.86 - y) - m


# ------------------------------------------------------------------------------------------------ build

def build_body():
    G = body_grid(170)
    objs = {}

    def cuts_ok(p, m=0.0):
        return all(c(p) <= m for c in CUTS) and cabin_open(p) <= 0

    # chassis skin: everything not a panel, a cut or the cabin opening
    def chassis_keep(p, q):
        return cuts_ok(p, GAP) and outside_all(p, PANELS, -GAP) and intake_ok(p)

    def intake_ok(p):
        return True

    def chassis_mat(p):
        q = prm(p[1])
        if intake(p) > 0.004:
            return 1
        if p[2] < q['B'] + 0.075 or (p[1] > 2.0 and p[2] < 0.62 and ax(p) < 0.6):
            return 2
        return 0

    def chassis_off(p, q):
        o = 0.0
        s = intake(p)
        if s > -0.02:
            o -= 0.075 * smooth(-0.01, 0.06, s)
        return o
    def chassis_dark(p):
        q = prm(p[1])
        return max(intake(p) - 0.006, (q['B'] + 0.075) - p[2], min(p[1] - 2.0, 0.62 - p[2], 0.6 - ax(p)))
    objs['chassis'] = two_tone(G, 'chassis', chassis_keep, chassis_dark, ['paint', 'black_matte'], chassis_off)

    def panel(name, region, mats=('paint',), dark=None, offset=None):
        keep = lambda p, q: region(p) > GAP and cuts_ok(p, GAP)
        if dark:
            return two_tone(G, name, keep, dark, list(mats), offset)
        return G.build(name, keep, list(mats), None, offset)

    # bonnet with an S-duct vent
    def vent(p):
        return min(0.32 - ax(p), p[1] + 1.96, -1.74 - p[1])
    objs['bonnet'] = panel('bonnet', bonnet, ('paint', 'black_matte'), lambda p: vent(p) - 0.006,
                           lambda p, q: -0.012 * smooth(0.0, 0.03, vent(p)))
    objs['boot'] = panel('boot', boot)
    objs['door_dside_f'] = panel('door_dside_f', lambda p: door(p) if p[0] > 0 else -1)
    objs['door_pside_f'] = panel('door_pside_f', lambda p: door(p) if p[0] < 0 else -1)

    # front bumper: the mouth and two corner intakes, recessed and black, with a carbon splitter below
    def mouth(p):
        return min(0.58 - 0.08 * (p[2] - 0.2) / 0.2 - ax(p), 0.36 - p[2], -1.98 - p[1])

    def corner(p):
        a = ax(p)
        return min(0.07 * (1 - math.hypot((a - 0.76) / 0.12, (p[2] - 0.30) / 0.065)), -1.86 - p[1])
    objs['bumper_f'] = panel('bumper_f', bumper_f, ('paint', 'black_matte'),
                             lambda p: max(mouth(p), corner(p), 0.17 - p[2]) - 0.004,
                             lambda p, q: -0.04 * smooth(0.0, 0.04, max(mouth(p), corner(p))))

    # rear bumper: black grille between the lamps, diffuser underneath
    def grille(p):
        return min(0.56 - ax(p), 0.58 - p[2], p[1] - 2.06, p[2] - 0.30)
    objs['bumper_r'] = panel('bumper_r', bumper_r, ('paint', 'black_matte'),
                             lambda p: max(grille(p), 0.33 - p[2]) - 0.004,
                             lambda p, q: -0.03 * smooth(0.0, 0.03, grille(p)))

    # lamps: lenses a touch proud of the skin
    objs['headlight_l'] = G.build('headlight_l', lambda p, q: p[0] > 0 and headlamp(p) > 0.0,
                                  ['lens'], None, lambda p, q: 0.002)
    objs['headlight_r'] = G.build('headlight_r', lambda p, q: p[0] < 0 and headlamp(p) > 0.0,
                                  ['lens'], None, lambda p, q: 0.002)
    objs['taillight_l'] = G.build('taillight_l', lambda p, q: p[0] > 0 and taillamp(p) > 0.0, ['tail'],
                                  None, lambda p, q: 0.003)
    objs['taillight_r'] = G.build('taillight_r', lambda p, q: p[0] < 0 and taillamp(p) > 0.0, ['tail'],
                                  None, lambda p, q: 0.003)

    # inner shell: dark, seen through the shut lines and the cabin
    Gi = body_grid(85)
    objs['inner'] = Gi.build('inner', lambda p, q: arch(p) <= -0.004 and cabin_open(p) <= -0.004 and intake(p) < -0.03,
                             ['inner'], offset=lambda p, q: -0.02, reverse=True)
    return objs


def build_canopy():
    G = canopy_grid()
    glass = [windscreen, side_window, rear_window]
    roof = G.build('roof', lambda p, q: all(g(q, -0.012) <= 0 for g in glass), ['paint'])
    ws = G.build('windscreen', lambda p, q: windscreen(q, 0) > 0, ['glass'])
    wl = G.build('window_lf', lambda p, q: q[1] > 0 and side_window(q, 0) > 0, ['glass'])
    wr = G.build('window_rf', lambda p, q: q[1] < 0 and side_window(q, 0) > 0, ['glass'])
    rw = G.build('windscreen_r', lambda p, q: rear_window(q, 0) > 0, ['glass'])
    inner = G.build('roof_inner', lambda p, q: all(g(q, 0.025) <= 0 for g in glass), ['inner'],
                    offset=lambda p, q: -0.012, reverse=True)
    return roof, inner, {'windscreen': ws, 'window_lf': wl, 'window_rf': wr, 'windscreen_r': rw}


def build_cabin():
    parts = []
    parts.append(box('floor', (0, 0.02, 0.215), (0.72, 0.90, 0.012), 'inner'))
    parts.append(box('bulkhead', (0, 0.90, 0.52), (0.72, 0.015, 0.33), 'inner'))
    parts.append(box('dash', (0, -0.70, 0.70), (0.74, 0.16, 0.07), 'leather'))
    parts.append(box('dash_lower', (0, -0.76, 0.48), (0.70, 0.10, 0.17), 'inner'))
    parts.append(box('tunnel', (0, -0.10, 0.31), (0.11, 0.70, 0.09), 'carbon'))
    for sx in (1, -1):
        x = 0.36 * sx
        parts.append(box('seat_base', (x, 0.28, 0.29), (0.23, 0.24, 0.06), 'leather'))
        parts.append(box('seat_back', (x, 0.56, 0.62), (0.23, 0.05, 0.30), 'leather', rot=math.radians(-17)))
        parts.append(box('seat_bolster_o', (x + 0.20 * sx, 0.40, 0.45), (0.035, 0.34, 0.13), 'leather_red'))
        parts.append(box('seat_bolster_i', (x - 0.20 * sx, 0.40, 0.45), (0.035, 0.34, 0.13), 'leather_red'))
    # steering wheel on the driver's side (+X)
    sw = []
    n = 28
    for i in range(n + 1):
        a = 2 * math.pi * i / n
        v = Vector((0.17 * math.cos(a), 0.0, 0.16 * math.sin(a)))
        v = Matrix.Rotation(math.radians(-22), 3, 'X') @ v
        sw.append(tuple(Vector((0.36, -0.40, 0.73)) + v))
    parts.append(tube('wheel_rim', sw, 0.016, 'leather', n=8))
    parts.append(tube('column', [(0.36, -0.40, 0.73), (0.36, -0.62, 0.66)], 0.03, 'inner', n=10))
    return parts


def build_wells_and_brakes():
    parts = []
    for sy in (-1, 1):
        for sx in (1, -1):
            cy = sy * WY
            # liner: a half drum over the wheel and an inner wall
            vs, fs = [], []
            n, m = 28, 10
            xs_ = [sx * (0.46 + (0.95 - 0.46) * t / m) for t in range(m + 1)]
            for i in range(n + 1):
                ang = math.radians(-12 + 204 * i / n)
                for x in xs_:
                    yy, zz = cy + (WR + 0.01) * math.cos(ang), WZ + (WR + 0.01) * math.sin(ang)
                    zz = min(zz, surf_top(x * 0.98, yy) - 0.025)
                    vs.append((x, yy, zz))
            for i in range(n):
                for t in range(m):
                    a0 = i * (m + 1) + t
                    fs.append((a0, a0 + 1, a0 + m + 2, a0 + m + 1))
            liner = make('liner', vs, fs, ['inner'])
            # orient towards the wheel
            bm = bmesh.new(); bm.from_mesh(liner.data)
            for f in bm.faces:
                c = f.calc_center_median()
                if f.normal.dot(Vector((0, cy, WZ)) - Vector((0, c.y, c.z))) < 0:
                    f.normal_flip()
            bm.to_mesh(liner.data); bm.free()
            parts.append(liner)
            wv, wf = [], []
            for i in range(13):
                yy = cy - WR + 2 * WR * i / 12
                wv += [(0.46 * sx, yy, 0.13), (0.46 * sx, yy, surf_top(0.46, yy) - 0.03)]
            for i in range(12):
                wf.append((i * 2, i * 2 + 2, i * 2 + 3, i * 2 + 1))
            wall = make('well_wall', wv, wf, ['inner'], flat=True)
            for poly in wall.data.polygons:
                if (poly.normal.x > 0) != (sx > 0):
                    poly.flip()
            parts.append(wall)
            # caliper: an arc block behind the disc, top-rear
            vs, fs = [], []
            k = 8
            for i in range(k + 1):
                a = math.radians(18 + 56 * i / k)
                for r in (0.155, 0.215):
                    for dx in (-0.026, 0.030):
                        vs.append((sx * (WX + dx - 0.04), cy + r * math.cos(a), WZ + r * math.sin(a)))
            for i in range(k):
                b = i * 4
                # quads between consecutive (r, dx) slices
                fs += [(b, b + 4, b + 5, b + 1), (b + 2, b + 3, b + 7, b + 6),
                       (b, b + 2, b + 6, b + 4), (b + 1, b + 5, b + 7, b + 3)]
            fs += [(0, 1, 3, 2), (k * 4, k * 4 + 2, k * 4 + 3, k * 4 + 1)]
            parts.append(recalc(make('caliper', vs, fs, ['caliper'], flat=True)))
    return parts


def build_wheel(name, left, front):
    """a wheel at the origin, axle along X, face outward (+X on the left side)"""
    m = not left
    parts = []
    tire = [(0.245, 0.126), (0.30, 0.139), (0.326, 0.136), (0.338, 0.122), (0.343, 0.095), (0.345, 0.0),
            (0.343, -0.095), (0.338, -0.122), (0.326, -0.136), (0.30, -0.139), (0.245, -0.126)]
    parts.append(lathe('tire', tire, 'tire', seg=72, mirror=m, sharp=55))
    rim = [(0.250, 0.129), (0.250, 0.118), (0.238, 0.113), (0.233, -0.118), (0.242, -0.126), (0.228, -0.126),
           (0.224, 0.100), (0.229, 0.118)]
    parts.append(lathe('rim', rim, 'rim', seg=72, mirror=m))
    hub = [(0.0, 0.086), (0.034, 0.086), (0.042, 0.079), (0.074, 0.074), (0.088, 0.060), (0.088, 0.030), (0.0, 0.030)]
    parts.append(lathe('hub', hub, 'rim', seg=40, mirror=m))
    parts.append(lathe('cap', [(0.0, 0.0875), (0.030, 0.0875), (0.030, 0.080), (0.0, 0.080)], 'hub', seg=24,
                       mirror=m))
    disc = [(0.095, -0.022), (0.192, -0.022), (0.192, 0.010), (0.095, 0.010)]
    parts.append(lathe('disc', disc, 'disc', seg=48, mirror=m))
    sgn = -1 if m else 1
    # five double spokes, dished: the hub sits further in than the rim lip
    for i in range(5):
        for side in (-1, 1):
            ph = 2 * math.pi * i / 5 + side * 0.085
            rings = []
            for s in range(6):
                r = 0.066 + (0.228 - 0.066) * s / 5
                xa = 0.064 + 0.052 * (s / 5) ** 1.3
                w = 0.020 - 0.006 * s / 5
                th = 0.024
                spread = side * 0.012 * (s / 5)     # the pair opens toward the rim
                c, d = math.cos(ph), math.sin(ph)
                tdir = Vector((0, -d, c))
                rdir = Vector((0, c, d))
                ctr = rdir * r + tdir * spread
                ring = []
                for (a, b) in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    v = ctr + tdir * (a * w) + Vector((sgn * (xa + b * th / 2), 0, 0))
                    ring.append(tuple(v))
                rings.append(ring)
            vs = [v for r in rings for v in r]
            fs = []
            for a in range(len(rings) - 1):
                for k in range(4):
                    k2 = (k + 1) % 4
                    fs.append((a * 4 + k, a * 4 + k2, (a + 1) * 4 + k2, (a + 1) * 4 + k))
            fs.append((0, 3, 2, 1)); e = (len(rings) - 1) * 4; fs.append((e, e + 1, e + 2, e + 3))
            parts.append(recalc(make('spoke', vs, fs, ['rim'], sharp=30)))
    for i in range(5):
        ph = 2 * math.pi * (i + 0.5) / 5
        c = (sgn * 0.075, 0.056 * math.cos(ph), 0.056 * math.sin(ph))
        parts.append(lathe('nut', [(0.0, 0.016), (0.011, 0.016), (0.011, 0.0), (0.0, 0.0)], 'chrome', seg=6,
                           center=(c[0] + (0 if not m else 0), c[1], c[2]), mirror=m))
    ob = join(parts, name)
    recalc(ob)
    return ob


def splitter():
    """a thin carbon blade 2 cm proud of the nose's lower edge"""
    xs = [-0.86 + 1.72 * i / 40 for i in range(41)]
    front = []
    for x in xs:
        y = -L2
        while y < -1.6 and end_round(y) * (prm(y)['W'] - 0.10) < abs(x):
            y += 0.004
        front.append((x, y - 0.025))
    vs = []
    for x, y in front:
        for z in (0.104, 0.118):
            vs += [(x, y, z), (x, -1.80, z)]
    fs = []
    for i in range(40):
        a, b = i * 4, (i + 1) * 4
        fs += [(a + 2, b + 2, b + 3, a + 3), (a, a + 1, b + 1, b), (a, b, b + 2, a + 2), (a + 1, a + 3, b + 3, b + 1)]
    fs += [(0, 2, 3, 1), (160, 161, 163, 162)]
    return recalc(make('splitter', vs, fs, ['carbon'], sharp=30))


def build_mirror(sx):
    parts = [ellipsoid('mirror_head', (sx * 0.99, -0.62, 0.845), (0.085, 0.058, 0.042), 'paint'),
             tube('mirror_arm', [(sx * 0.90, -0.66, 0.745), (sx * 0.94, -0.645, 0.80), (sx * 0.965, -0.625, 0.83)],
                  0.015, 'black_gloss', n=10),
             box('mirror_glass', (sx * 0.99, -0.57, 0.845), (0.072, 0.004, 0.034), 'chrome')]
    return parts


def build():
    body = build_body()
    roof, roof_inner, glass = build_canopy()

    extras = build_cabin() + build_wells_and_brakes()
    # front splitter and rear diffuser fins
    fsplit = splitter()
    fins = [box('fin', (x, 2.08, 0.20), (0.006, 0.16, 0.06), 'carbon') for x in (-0.40, -0.20, 0.0, 0.20, 0.40)]
    pipes = []
    for x in (-0.33, -0.19, 0.19, 0.33):
        pipes.append(lathe('pipe', [(0.040, 2.07), (0.045, 2.07), (0.045, 2.265), (0.040, 2.265)], 'chrome', seg=24,
                           axis='Y', center=(x, 0, 0.40), closed=True))
        pipes.append(lathe('pipe_in', [(0.0, 2.25), (0.038, 2.25)], 'inner', seg=24, axis='Y',
                           center=(x, 0, 0.40), closed=False))
    # engine-cover louvres
    louv = [box('louvre', (0, 1.52 + 0.075 * i, 0.905 + 0.004 * i), (0.36, 0.012, 0.006), 'black_gloss')
            for i in range(6)]

    chassis = join([body['chassis'], body['inner'], roof, roof_inner] + extras, 'chassis')
    bumper_f = join([body['bumper_f'], fsplit], 'bumper_f')
    bumper_r = join([body['bumper_r']] + fins + pipes, 'bumper_r')
    boot = join([body['boot']] + louv, 'boot')
    door_l = join([body['door_dside_f']] + build_mirror(1), 'door_dside_f')
    door_r = join([body['door_pside_f']] + build_mirror(-1), 'door_pside_f')

    wheels = {}
    for nm, sx, sy in (('wheel_lf', 1, -1), ('wheel_rf', -1, -1), ('wheel_lr', 1, 1), ('wheel_rr', -1, 1)):
        w = build_wheel(nm, sx > 0, sy < 0)
        w.location = (sx * WX, sy * WY, WZ)
        wheels[nm] = w

    # pivots
    set_origin(door_l, (0.93, -0.90, 0.62))
    set_origin(door_r, (-0.93, -0.90, 0.62))
    set_origin(body['bonnet'], (0.0, -1.00, 0.79))
    set_origin(boot, (0.0, 1.30, 0.90))
    for k, ob in (('bumper_f', bumper_f), ('bumper_r', bumper_r)):
        pass
    parts = [door_l, door_r, body['bonnet'], boot, bumper_f, bumper_r, body['headlight_l'], body['headlight_r'],
             body['taillight_l'], body['taillight_r']] + list(glass.values()) + list(wheels.values())

    # collision: a convex hull of the body, kept low-poly
    bm = bmesh.new()
    for p in list(chassis.data.vertices)[::23]:
        bm.verts.new(p.co)
    for ob in (bumper_f, bumper_r, body['bonnet'], boot):
        for p in list(ob.data.vertices)[::23]:
            bm.verts.new(ob.matrix_world @ p.co)
    bmesh.ops.convex_hull(bm, input=bm.verts)
    bmesh.ops.dissolve_limit(bm, angle_limit=math.radians(8), verts=bm.verts, edges=bm.edges)
    loose = [v for v in bm.verts if not v.link_faces]
    bmesh.ops.delete(bm, geom=loose, context='VERTS')
    me = bpy.data.meshes.new('chassis_collision'); bm.to_mesh(me); bm.free()
    col = bpy.data.objects.new('chassis_collision', me)
    scene.collection.objects.link(col)
    col.display_type = 'WIRE'; col.hide_render = True
    parts.append(col)

    if OPT.get('front') == '+y':
        R = Matrix.Rotation(math.pi, 4, 'Z')
        for ob in [chassis] + parts:
            ob.data.transform(R.to_3x3().to_4x4())
            ob.location = R @ ob.location
    for ob in parts:
        ob.parent = chassis
    return chassis, parts


def report(objs):
    bpy.context.view_layer.update()
    tris = 0
    for ob in objs:
        if ob.type != 'MESH' or ob.name == 'chassis_collision':
            continue
        t = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        tris += t
        print(f'  {ob.name:16s} {t:7d} tris  origin {tuple(round(v, 3) for v in ob.matrix_world.translation)}')
    xs, ys, zs = [], [], []
    for ob in objs:
        if ob.type == 'MESH' and ob.name != 'chassis_collision':
            for v in ob.data.vertices:
                w = ob.matrix_world @ v.co
                xs.append(w.x); ys.append(w.y); zs.append(w.z)
    print(f'TOTAL {tris} tris; size {max(xs) - min(xs):.3f} x {max(ys) - min(ys):.3f} x {max(zs) - min(zs):.3f} m')


# ------------------------------------------------------------------------------------------------ render

def render(prefix, views):
    for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'BLENDER_WORKBENCH'):
        try:
            scene.render.engine = eng
            break
        except TypeError:
            continue
    scene.render.resolution_x, scene.render.resolution_y = 1400, 800
    try:
        scene.view_settings.view_transform = 'AgX'
    except TypeError:
        pass
    world = bpy.data.worlds.new('w'); scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    bg = nt.nodes['Background']
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
    ramp.color_ramp.elements[0].position = 0.45
    ramp.color_ramp.elements[0].color = (0.16, 0.16, 0.17, 1)
    ramp.color_ramp.elements[1].position = 0.62
    ramp.color_ramp.elements[1].color = (0.78, 0.82, 0.88, 1)
    nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
    bg.inputs['Strength'].default_value = 1.0
    # ground
    g = bpy.data.meshes.new('ground')
    s = 40
    g.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    gm = bpy.data.materials.new('groundm'); gm.use_nodes = True
    gp = gm.node_tree.nodes['Principled BSDF']
    gp.inputs['Base Color'].default_value = (0.32, 0.32, 0.33, 1); gp.inputs['Roughness'].default_value = 0.6
    g.materials.append(gm)
    go = bpy.data.objects.new('ground', g); scene.collection.objects.link(go)
    # softboxes for the paint to reflect
    for i, (loc, rot, size, e) in enumerate(((( 0, 0, 5.5), (0, 0, 0), (3.0, 7.0), 900),
                                             ((-6, -3, 3.0), (0, math.radians(-60), math.radians(-25)), (4, 3), 500),
                                             ((6, 3, 3.0), (0, math.radians(60), math.radians(-25)), (4, 3), 400))):
        ld = bpy.data.lights.new(f'area{i}', 'AREA'); ld.shape = 'RECTANGLE'
        ld.size, ld.size_y = size; ld.energy = e
        lo = bpy.data.objects.new(f'area{i}', ld); lo.location = loc; lo.rotation_euler = rot
        scene.collection.objects.link(lo)
    sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 2.2; sun.rotation_euler = (math.radians(40), math.radians(12), math.radians(30))
    try:
        sun.data.angle = math.radians(3)
    except AttributeError:
        pass
    scene.collection.objects.link(sun)
    for ob in scene.objects:
        if ob.name == 'chassis_collision':
            ob.hide_render = True
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
    scene.collection.objects.link(cam); scene.camera = cam
    sgn = -1 if OPT.get('front') == '+y' else 1
    V = {'q3f': ((5.2, -5.6, 1.55), (0, -0.2, 0.52), 50), 'side': ((8.6, 0, 0.75), (0, 0, 0.55), 50),
         'q3r': ((-5.0, 5.6, 1.7), (0, 0.2, 0.55), 50), 'front': ((0, -8.5, 0.85), (0, 0, 0.55), 55),
         'rear': ((0, 8.5, 0.95), (0, 0, 0.55), 55), 'top': ((0, 0.001, 11), (0, 0, 0), 50),
         'wheel': ((3.0, -2.6, 0.55), (0.85, -1.35, 0.36), 85), 'cabin': ((2.6, -1.4, 2.4), (0, -0.2, 0.7), 40)}
    for name in views:
        pos, tgt, lens = V[name]
        pos = Vector((pos[0], pos[1] * sgn, pos[2])); tgt = Vector((tgt[0], tgt[1] * sgn, tgt[2]))
        cam.location = pos; cam.data.lens = lens
        cam.rotation_euler = (tgt - pos).to_track_quat('-Z', 'Y').to_euler()
        scene.render.filepath = f'{prefix}-{name}.png'
        bpy.ops.render.render(write_still=True)
    print('RENDER OK')


if 'render' in OPT:
    bpy.ops.wm.open_mainfile(filepath=OPT['blend'])
    scene = bpy.context.scene
    render(OPT['render'], OPT.get('views', 'q3f,side,q3r,front,rear,top').split(','))
else:
    chassis, parts = build()
    report([chassis] + parts)
    if OPT.get('blend'):
        bpy.ops.wm.save_as_mainfile(filepath=OPT['blend'])
    if OPT.get('glb'):
        bpy.ops.object.select_all(action='DESELECT')
        for ob in [chassis] + parts:
            if ob.name != 'chassis_collision':
                ob.select_set(True)
        bpy.ops.export_scene.gltf(filepath=OPT['glb'], use_selection=True, export_apply=True)
    print('CAR OK')
