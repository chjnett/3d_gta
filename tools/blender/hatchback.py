# A generic compact five-door city hatchback (original design, no badges): short overhangs, tall glasshouse,
# steep hatch, rounded friendly face. A traffic car for the SEOUL game, built the same way as car.py (one lofted
# body surface from cross-sections, wheel arches cut with booleans, separate named moving parts).
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/hatchback.py -- \
#       src/public/models/cars/hatchback.glb tools/blender/hatchback.blend
#
# Size: 3.95 m long, 1.72 m wide, 1.50 m tall; axles at Y = -1.25 / +1.25, wheel centres at X = +-0.76,
# radius 0.32 m, tyre width 0.20 m. Front faces -Y, up +Z, ground at Z = 0. The driver's side is +X.
# Moving parts: wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on the axle), door_dside_f / door_pside_f
# (with their window glass and mirror; origin on the front hinge line), steeringw (origin on its hub).
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/hatchback.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

HL = 1.975                   # half length
YF, YR = -1.25, 1.25         # front / rear axle
WR = 0.32                    # wheel radius
WW = 0.20                    # tyre width
TW = 0.76                    # half track
ARCH = 0.372                 # wheel-arch radius


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, alpha=1.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if alpha < 1:
        p.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            m.blend_method = 'BLEND'
    MATS[name] = m
    return m


def paint():    return mat('paint', 0x8a8c90, 0.3, 0.35)
def black():    return mat('trim_black', 0x111112, 0.6)
def glass():    return mat('glass', 0x18222a, 0.05, alpha=0.4)
def lamp_w():   return mat('lamp_white', 0xeef1f6, 0.15, 0.3)
def lamp_r():   return mat('lamp_red', 0xc0120c, 0.2)
def lamp_a():   return mat('lamp_amber', 0xf09010, 0.2)
def chrome():   return mat('chrome', 0xd2d5da, 0.12, 1.0)
def rim():      return mat('rim', 0xa4a8ae, 0.3, 1.0)
def tyre():     return mat('tyre', 0x161616, 0.9)
def interior(): return mat('interior', 0x2a2826, 0.8)
def plate():    return mat('plate', 0xf2f2f0, 0.5)


# ------------------------------------------------------------------------------------------------ helpers

def smooth(a, b, x):
    t = max(0.0, min(1.0, (x - a) / (b - a)))
    return t * t * (3 - 2 * t)


def curve(keys):
    """monotone cubic (Fritsch-Carlson) through (y, value) keys; clamped at the ends"""
    xs, ys = [k[0] for k in keys], [k[1] for k in keys]
    n = len(xs)
    d = [(ys[i + 1] - ys[i]) / (xs[i + 1] - xs[i]) for i in range(n - 1)]
    m = [d[0]] + [0.0 if d[i - 1] * d[i] <= 0 else (d[i - 1] + d[i]) / 2 for i in range(1, n - 1)] + [d[-1]]
    for i in range(n - 1):
        if d[i] == 0:
            m[i] = m[i + 1] = 0.0
        else:
            a, b = m[i] / d[i], m[i + 1] / d[i]
            h = a * a + b * b
            if h > 9:
                t = 3 / math.sqrt(h)
                m[i], m[i + 1] = t * a * d[i], t * b * d[i]

    def f(x):
        if x <= xs[0]: return ys[0]
        if x >= xs[-1]: return ys[-1]
        i = max(j for j in range(n - 1) if xs[j] <= x)
        h = xs[i + 1] - xs[i]; t = (x - xs[i]) / h
        h00, h10 = 2 * t ** 3 - 3 * t ** 2 + 1, t ** 3 - 2 * t ** 2 + t
        h01, h11 = -2 * t ** 3 + 3 * t ** 2, t ** 3 - t ** 2
        return h00 * ys[i] + h10 * h * m[i] + h01 * ys[i + 1] + h11 * h * m[i + 1]
    return f


def world_loc(ob):
    w = Vector((0, 0, 0))
    while ob is not None:
        w += ob.location
        ob = ob.parent
    return w


def reparent(ob, parent):
    w = world_loc(ob)
    ob.parent = parent
    ob.matrix_parent_inverse.identity()
    ob.location = w - (world_loc(parent) if parent else Vector((0, 0, 0)))
    return ob


def link(ob, parent=None):
    scene.collection.objects.link(ob)
    if parent:
        reparent(ob, parent)
    return ob


def mesh_object(name, verts, faces, mats, face_mats=None, origin=None, parent=None, sharp=None):
    o = Vector(origin) if origin else Vector((0, 0, 0))
    me = bpy.data.meshes.new(name)
    me.from_pydata([Vector(v) - o for v in verts], [], faces)
    me.validate()
    for m in mats:
        me.materials.append(m)
    if face_mats:
        for p, i in zip(me.polygons, face_mats):
            p.material_index = i
    for p in me.polygons:
        p.use_smooth = True
    if sharp:
        me.set_sharp_from_angle(angle=math.radians(sharp))
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob, parent)


def grid_faces(rows, cols, wrap=False):
    faces = []
    span = cols if wrap else cols - 1
    for a in range(rows - 1):
        for k in range(span):
            k2 = (k + 1) % cols
            faces.append((a * cols + k, a * cols + k2, (a + 1) * cols + k2, (a + 1) * cols + k))
    return faces


# ------------------------------------------------------------------------------------------------ the body surface
# keys along the car, nose (-1.975) to tail (+1.975)
fW = curve([(-1.975, 0.64), (-1.96, 0.72), (-1.92, 0.79), (-1.82, 0.835), (-1.6, 0.855), (-1.2, 0.86), (1.2, 0.86),
            (1.6, 0.855), (1.82, 0.84), (1.92, 0.81), (1.96, 0.77), (1.975, 0.70)])      # half width, widest point
fF = curve([(-1.975, 0.36), (-1.955, 0.27), (-1.88, 0.21), (-1.65, 0.17), (1.6, 0.17), (1.85, 0.21), (1.95, 0.27),
            (1.975, 0.34)])                                                                  # floor
fS = curve([(-1.975, 0.43), (-1.9, 0.49), (-1.5, 0.53), (0.0, 0.53), (1.5, 0.55), (1.9, 0.55), (1.975, 0.48)])
fD = curve([(-1.975, 0.52), (-1.965, 0.62), (-1.93, 0.71), (-1.82, 0.77), (-1.6, 0.81), (-1.2, 0.85), (-0.85, 0.89),
            (-0.4, 0.925), (0.4, 0.955), (1.1, 0.985), (1.5, 1.0), (1.8, 0.995), (1.9, 0.975), (1.945, 0.92),
            (1.962, 0.82), (1.975, 0.58)])                                                   # shoulder / beltline
fC = curve([(-1.975, 0.55), (-1.965, 0.66), (-1.94, 0.75), (-1.88, 0.81), (-1.7, 0.86), (-1.3, 0.92),
            (-0.88, 0.975), (-0.7, 1.10), (-0.5, 1.25), (-0.3, 1.38), (-0.1, 1.465), (0.15, 1.50), (0.9, 1.50),
            (1.3, 1.485), (1.48, 1.455), (1.62, 1.34), (1.74, 1.19), (1.84, 1.075), (1.91, 1.02), (1.945, 0.97),
            (1.962, 0.86), (1.975, 0.62)])                                                   # centre top
fCab = curve([(-0.98, 0.0), (-0.80, 1.0), (1.70, 1.0), (1.90, 0.0)])                          # glasshouse weight
fGR = curve([(-0.9, 0.74), (-0.45, 0.70), (0.1, 0.68), (1.2, 0.68), (1.55, 0.65), (1.8, 0.58)])  # roof edge


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.80, zF)
    C = (W * 0.975, zF + (zS - zF) * 0.5)
    D = (W, zS)
    E = (W * 0.985, zS + (zD - zS) * 0.70)
    F = (W * 0.935, zD)
    Kd = (W * 0.66, zC + (zD - zC) * 0.40)
    Kc = (min(0.80, W * 0.91), zD + 0.015)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.32, zC + (zD - zC) * 0.08)
    Lc = (min(fGR(y), K[0] - 0.04), K[1] + (zC - K[1]) * 0.90)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
SEG_N = [3, 3, 2, 3, 3, 3, 4, 5]          # base samples per section segment (A-B, B-C, ... L-J)
S_EXTRA = [2.15, 2.17, 4.50, 4.52, 5.90, 5.92, 6.12, 6.90, 6.92, 6.94, 7.06, 7.08]
S_VALUES = sorted(set([round(i + k / n, 4) for i, n in enumerate(SEG_N) for k in range(n)] + S_EXTRA + [float(NSEG)]))


def cr(p0, p1, p2, p3, t):
    t2, t3 = t * t, t * t * t
    return tuple(0.5 * ((2 * p1[i]) + (-p0[i] + p2[i]) * t + (2 * p0[i] - 5 * p1[i] + 4 * p2[i] - p3[i]) * t2 +
                        (-p0[i] + 3 * p1[i] - 3 * p2[i] + p3[i]) * t3) for i in range(2))


def section(y, s):
    P = controls(y)
    P = [(-P[1][0], P[1][1])] + P + [(-P[7][0], P[7][1])]
    i = min(int(s), NSEG - 1)
    return cr(P[i], P[i + 1], P[i + 2], P[i + 3], s - i)


def S(y, s, side=1):
    x, z = section(y, s)
    return Vector((max(0.0, x) * side, y, z))


def normal(y, s, side=1):
    e = 1e-3
    du = S(y + e, s, side) - S(y - e, s, side)
    dv = S(y, min(s + e, NSEG), side) - S(y, max(s - e, 0), side)
    n = du.cross(dv) * side
    c = S(y, s, side)
    out = Vector((c.x, c.y * 0.3, c.z - 0.6))
    if n.dot(out) < 0:
        n = -n
    return n.normalized() if n.length > 1e-9 else out.normalized()


# shut lines: thin station pairs (y, y + GAP)
GAP = 0.006
Y_DOOR0, Y_DOOR1, Y_RDOOR1 = -0.80, 0.115, 0.86      # front door front / B-pillar split / rear door rear
Y_COWL, Y_BONF, Y_HATCH = -0.905, -1.895, 1.50       # bonnet rear / bonnet front / hatch top
Y_BUMPF, Y_BUMPR = -1.70, 1.70                       # bumper seams ahead of / behind the arches
Y_LINES = [Y_DOOR0, Y_DOOR1, Y_RDOOR1, Y_COWL, Y_BONF, Y_HATCH, Y_BUMPF, Y_BUMPR]

NST = 58
STATIONS = []
for j in range(NST + 1):
    t = j / NST
    f = 0.35 * t + 0.65 * (0.5 - 0.5 * math.cos(math.pi * t))
    STATIONS.append(-HL + 2 * HL * f)
FORCED = [v for y in Y_LINES for v in (y, y + GAP)]
STATIONS = sorted([y for y in STATIONS if min(abs(y - v) for v in FORCED) > 0.004] + FORCED)

# ------------------------------------------------------------------------------------------------ parts
P_CHASSIS, P_DOOR_D, P_DOOR_P, P_WIN_D, P_WIN_P, P_GLASS = range(6)


def in_(a, lo, hi):
    return lo < a < hi


def classify(y, s, x):
    side = 1 if x >= 0 else -1
    if in_(y, -0.86, -0.15) and s > 7.08:
        return P_GLASS                                   # windscreen
    if in_(y, 1.53, 1.83) and s > 7.12:
        return P_GLASS                                   # hatch glass
    if in_(y, -0.70, 0.07) and in_(s, 6.12, 6.90):
        return P_WIN_D if side > 0 else P_WIN_P          # front door windows
    if in_(y, 0.17, 0.80) and in_(s, 6.12, 6.90):
        return P_GLASS                                   # rear door windows
    if in_(y, 0.93, 1.42) and in_(s, 6.12, 6.90):
        return P_GLASS                                   # quarter windows
    if in_(y, Y_DOOR0 + GAP, Y_DOOR1) and in_(s, 2.17, 7.06):
        return P_DOOR_D if side > 0 else P_DOOR_P
    return P_CHASSIS


M_PAINT, M_BLACK = 0, 1


def surface_material(y, s):
    if s < 2.15 and not (y < -1.70 or y > 1.70):
        return M_BLACK                                   # underside and the black sill cladding
    if s < 1.2:
        return M_BLACK                                   # underside under the bumpers
    for yl, s0, s1 in ((Y_DOOR0, 2.1, 7.08), (Y_DOOR1, 2.1, 7.08), (Y_RDOOR1, 2.1, 7.08), (Y_COWL, 5.9, 8.1),
                       (Y_BONF, 5.9, 8.1), (Y_HATCH, 6.92, 8.1), (Y_BUMPF, 1.6, 4.52), (Y_BUMPR, 1.6, 4.52)):
        if in_(y, yl, yl + GAP) and in_(s, s0, s1):
            return M_BLACK                               # vertical shut lines
    if in_(s, 2.15, 2.17) and in_(y, Y_DOOR0, Y_RDOOR1 + GAP):
        return M_BLACK                                   # door bottoms
    if in_(s, 5.90, 5.92) and in_(y, Y_BONF, Y_COWL + GAP):
        return M_BLACK                                   # bonnet sides
    if in_(s, 6.92, 6.94) and in_(y, Y_HATCH, 1.95):
        return M_BLACK                                   # hatch sides
    if in_(s, 4.50, 4.52) and (y < Y_BUMPF + GAP or y > Y_BUMPR):
        return M_BLACK                                   # bumper tops
    if in_(y, -0.80, 0.87) and in_(s, 5.98, 7.08):
        return M_BLACK                                   # door window frames / B-pillar
    if in_(y, -0.86, -0.15) and in_(s, 7.06, 7.09):
        return M_BLACK                                   # windscreen surround
    if in_(y, 0.87, 1.47) and in_(s, 6.05, 6.97):
        return M_BLACK                                   # quarter window surround
    if in_(y, 1.50, 1.86) and s > 7.06:
        return M_BLACK                                   # hatch glass surround
    if y < -1.94 and in_(s, 2.5, 3.75):
        return M_BLACK                                   # lower grille / intake
    if y > 1.945 and s < 2.25:
        return M_BLACK                                   # rear diffuser
    return M_PAINT


def build_body():
    full = len(S_VALUES) * 2 - 2
    order = [(s, 1) for s in S_VALUES] + [(s, -1) for s in reversed(S_VALUES[1:-1])]
    verts = [S(y, s, side) for y in STATIONS for s, side in order]
    faces, parts, fm = [], [], []
    for a in range(len(STATIONS) - 1):
        for k in range(full):
            k2 = (k + 1) % full
            q = (a * full + k, a * full + k2, (a + 1) * full + k2, (a + 1) * full + k)
            if order[k][1] > 0:
                q = q[::-1]
            faces.append(q)
            y = (STATIONS[a] + STATIONS[a + 1]) / 2
            s = (order[k][0] + order[k2][0]) / 2
            cx = sum(verts[i].x for i in q) / 4
            parts.append(classify(y, s, cx))
            fm.append(surface_material(y, s))
    for a, flip in ((0, False), (len(STATIONS) - 1, True)):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            f = (c, a * full + (k + 1) % full, a * full + k)
            faces.append(f[::-1] if flip else f)
            parts.append(P_CHASSIS)
            fm.append(M_BLACK)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (paint(), black()):
        me.materials.append(m)
    attr = me.attributes.new('part', 'INT', 'FACE')
    for i, p in enumerate(parts):
        attr.data[i].value = p
    for p, i in zip(me.polygons, fm):
        p.material_index = i
        p.use_smooth = True
    ob = bpy.data.objects.new('body', me)
    link(ob)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    return ob


def cut_arches(body):
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=ARCH, radius2=ARCH, depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.56 + 0.45), yc, WR + 0.015))
            me = bpy.data.meshes.new('cut'); bm.to_mesh(me); bm.free()
            me.materials.append(black())
            ob = bpy.data.objects.new('cut', me)
            coll.objects.link(ob)
            cutters.append(ob)
    mod = body.modifiers.new('arches', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.operand_type = 'COLLECTION'
    mod.collection = coll
    mod.solver = 'EXACT'
    try:
        mod.material_mode = 'TRANSFER'
    except Exception:
        pass
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(body.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    body.modifiers.clear()
    old = body.data
    body.data = me
    bpy.data.meshes.remove(old)
    for c in cutters:
        bpy.data.meshes.remove(c.data)
    bpy.data.collections.remove(coll)


def extract(src, keep, name, origin=None, parent=None, offset=0.0, mats=None):
    bm = bmesh.new(); bm.from_mesh(src.data)
    layer = bm.faces.layers.int.get('part')
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f, layer)], context='FACES')
    if offset:
        bm.normal_update()
        for v in bm.verts:
            v.co += v.normal * offset
    o = Vector(origin) if origin else Vector((0, 0, 0))
    for v in bm.verts:
        v.co -= o
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    if mats:
        me.materials.clear()
        for m in mats:
            me.materials.append(m)
        for p in me.polygons:
            p.material_index = 0
    else:
        for m in src.data.materials:
            me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob, parent)


def patch(name, y0, y1, s0, s1, off, mats, ny=8, ns=6, side=1, parent=None, face_mat=None):
    """a sheet lying on the body S(y, s), pushed out by off (lamps, plates). s0 / s1 may depend on y"""
    s0f = s0 if callable(s0) else (lambda y, v=s0: v)
    s1f = s1 if callable(s1) else (lambda y, v=s1: v)
    verts = []
    for a in range(ny + 1):
        y = y0 + (y1 - y0) * a / ny
        for b in range(ns + 1):
            s = s0f(y) + (s1f(y) - s0f(y)) * b / ns
            verts.append(S(y, s, side) + normal(y, s, side) * off)
    faces = grid_faces(ny + 1, ns + 1)
    fl = []
    for f in faces:
        p = verts[f[0]]; n = (verts[f[1]] - p).cross(verts[f[3]] - p)
        c = sum((verts[i] for i in f), Vector()) / 4
        fl.append(n.dot(Vector((c.x, c.y * 0.3, c.z - 0.6))))
    if sum(fl) < 0:
        faces = [f[::-1] for f in faces]
    fmats = [face_mat(i // ns, i % ns) for i in range(len(faces))] if face_mat else None
    return verts, faces, fmats


# ------------------------------------------------------------------------------------------------ primitives

def revolve(profile, segs, side):
    """profile: (w, r) points; w along the axle (+ = outward), r radius"""
    verts = []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        ca, sa = math.cos(a), math.sin(a)
        for w, r in profile:
            verts.append(Vector((w * side, r * ca, r * sa)))
    n = len(profile)
    faces = []
    for k in range(segs):
        k2 = (k + 1) % segs
        for i in range(n - 1):
            f = (k * n + i, k * n + i + 1, k2 * n + i + 1, k2 * n + i)
            faces.append(f if side > 0 else f[::-1])
    return verts, faces


def tube(a, b, r, segs=16):
    a, b = Vector(a), Vector(b)
    ax = (b - a).normalized()
    u = ax.orthogonal().normalized(); v = ax.cross(u)
    verts = [p + (u * math.cos(2 * math.pi * k / segs) + v * math.sin(2 * math.pi * k / segs)) * r
             for p in (a, b) for k in range(segs)]
    faces = [(k, (k + 1) % segs, segs + (k + 1) % segs, segs + k) for k in range(segs)]
    faces.append(tuple(range(segs))[::-1]); faces.append(tuple(range(segs, 2 * segs)))
    return verts, faces


def box(c, h):
    c, h = Vector(c), Vector(h)
    vs = [c + Vector((sx * h.x, sy * h.y, sz * h.z)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    fs = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return vs, fs


def ellipsoid(c, r, segs=12, rings=8):
    c = Vector(c)
    vs = []
    for i in range(1, rings):
        th = math.pi * i / rings
        for k in range(segs):
            ph = 2 * math.pi * k / segs
            vs.append(c + Vector((r[0] * math.sin(th) * math.cos(ph), r[1] * math.sin(th) * math.sin(ph), r[2] * math.cos(th))))
    top, bot = len(vs), len(vs) + 1
    vs += [c + Vector((0, 0, r[2])), c - Vector((0, 0, r[2]))]
    fs = []
    for i in range(rings - 2):
        for k in range(segs):
            k2 = (k + 1) % segs
            fs.append((i * segs + k, (i + 1) * segs + k, (i + 1) * segs + k2, i * segs + k2))
    for k in range(segs):
        fs.append((top, k, (k + 1) % segs))
        fs.append((bot, (rings - 2) * segs + (k + 1) % segs, (rings - 2) * segs + k))
    return vs, fs


def loft_rings(rings, cap=True):
    n = len(rings[0])
    vs = [Vector(p) for r in rings for p in r]
    fs = grid_faces(len(rings), n, wrap=True)
    if cap:
        fs.append(tuple(range(n))[::-1])
        fs.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    return vs, fs


def rounded_rect(cx, cy, cz, hw, hh, n=4, r=0.3):
    """a rounded rectangle ring, horizontal (normal +Z): hw across X, hh along Y"""
    pts = []
    rr = min(hw, hh) * r
    for ux, uy, a0 in ((hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)):
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            pts.append((cx + ux + rr * math.cos(a), cy + uy + rr * math.sin(a), cz))
    return pts


def assemble(name, pieces, mats, origin=None, parent=None, sharp=40, recalc=True):
    V, F, FM = [], [], []
    for item in pieces:
        (verts, faces), mi = item[0], item[1]
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        if callable(mi):
            FM.extend(mi(i) for i in range(len(faces)))
        elif isinstance(mi, list):
            FM.extend(mi)
        else:
            FM.extend([mi] * len(faces))
    ob = mesh_object(name, V, F, mats, FM, origin=origin, parent=parent, sharp=sharp)
    if recalc:
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data); bm.free()
    return ob


# ------------------------------------------------------------------------------------------------ build: body

body = build_body()
cut_arches(body)
body.data.set_sharp_from_angle(angle=math.radians(50))

GLASS_PARTS = (P_WIN_D, P_WIN_P, P_GLASS)
DOOR_PARTS = (P_DOOR_D, P_DOOR_P)
chassis = extract(body, lambda f, L: f[L] not in GLASS_PARTS and f[L] not in DOOR_PARTS, 'chassis')
chassis.data.set_sharp_from_angle(angle=math.radians(50))

hinge = {P_DOOR_D: S(Y_DOOR0 + GAP, 4.0, 1), P_DOOR_P: S(Y_DOOR0 + GAP, 4.0, -1)}
doors = {}
for p, nm in ((P_DOOR_D, 'door_dside_f'), (P_DOOR_P, 'door_pside_f')):
    doors[p] = extract(body, lambda f, L, p=p: f[L] == p, nm, origin=hinge[p], parent=chassis)
    doors[p].data.set_sharp_from_angle(angle=math.radians(50))
extract(body, lambda f, L: f[L] == P_WIN_D, 'window_lf', parent=doors[P_DOOR_D], offset=-0.006, mats=[glass()])
extract(body, lambda f, L: f[L] == P_WIN_P, 'window_rf', parent=doors[P_DOOR_P], offset=-0.006, mats=[glass()])
extract(body, lambda f, L: f[L] == P_GLASS, 'glass', parent=chassis, offset=-0.004, mats=[glass()])
bpy.data.meshes.remove(body.data)

# cabin liner: the inside of the glasshouse and the doors, facing inward, with the window openings left clear
ys = [y for y in STATIONS[::2] if -0.9 < y < 1.9]
ss = [s for s in S_VALUES if s >= 3.5]
lv, lf = [], []
order = [(s, 1) for s in ss] + [(s, -1) for s in reversed(ss[:-1])]
n = len(order)
for y in ys:
    for s, side in order:
        lv.append(S(y, s, side) - normal(y, s, side) * 0.03)
for a in range(len(ys) - 1):
    for k in range(n - 1):
        part = classify((ys[a] + ys[a + 1]) / 2, (order[k][0] + order[k + 1][0]) / 2, order[k][1])
        if part not in GLASS_PARTS:
            lf.append((a * n + k, a * n + k + 1, (a + 1) * n + k + 1, (a + 1) * n + k))
liner = mesh_object('cabin_liner', lv, lf, [interior()], parent=chassis)
bm = bmesh.new(); bm.from_mesh(liner.data)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.normal_update()
if sum((f.normal.dot(Vector((f.calc_center_median().x, 0, f.calc_center_median().z - 0.8))) for f in bm.faces)) > 0:
    bmesh.ops.reverse_faces(bm, faces=bm.faces)
bm.to_mesh(liner.data); bm.free()

# ------------------------------------------------------------------------------------------------ lamps, grille, plates
pieces = []
for side in (1, -1):
    # headlights: wide rounded lamps on the front corners, a chrome reflector band and an amber indicator at the outer end
    v, f, fm = patch('', -1.962, -1.75, lambda y: 4.58 + 0.30 * smooth(-1.962, -1.75, y),
                     lambda y: 5.84 + 0.04 * smooth(-1.962, -1.75, y), 0.004, None, ny=8, ns=5, side=side,
                     face_mat=lambda a, b: 2 if a >= 7 else 0 if b == 0 else 1)
    pieces.append(((v, f), fm))
    # tail lamps: tall lamps up the rear corners (D-pillar), amber indicator and white reversing lamp segments
    v, f, fm = patch('', 1.80, 1.962, lambda y: 4.55, lambda y: 6.45 - 0.3 * smooth(1.80, 1.962, y), 0.004, None,
                     ny=7, ns=8, side=side, face_mat=lambda a, b: 5 if b == 3 and a < 5 else 4 if b == 0 and a < 5 else 3)
    pieces.append(((v, f), fm))
    # side indicator repeaters on the front fenders
    v, f, fm = patch('', -1.10, -1.03, 4.3, 4.6, 0.003, None, ny=2, ns=2, side=side)
    pieces.append(((v, f), 2))
    # rear bumper reflectors
    v, f, fm = patch('', 1.90, 1.945, 3.3, 3.75, 0.003, None, ny=2, ns=2, side=side)
    pieces.append(((v, f), 3))
    # front fog / DRL slot in the bumper corners
    v, f, fm = patch('', -1.955, -1.86, 3.6, 3.95, 0.003, None, ny=3, ns=2, side=side)
    pieces.append(((v, f), 0))
lamps = assemble('lamps', pieces, [black(), lamp_w(), lamp_a(), lamp_r(), lamp_a(), lamp_w()], parent=chassis,
                 sharp=60, recalc=False)


def y_at(z, lo, hi, front):
    """station y where the centre line fC reaches height z on the nose (front) or the tail"""
    for _ in range(40):
        mid = (lo + hi) / 2
        if (fC(mid) > z) == front:
            hi = mid
        else:
            lo = mid
    return (lo + hi) / 2


# grille: a smiling black mouth across the nose below the bonnet edge, with a chrome strip
yg = y_at(0.70, -1.975, -1.90, True)
pieces = []
mouth = []
for t in range(9):
    u = -1 + 2 * t / 8
    x = 0.46 * u
    zc = 0.69 + 0.025 * (1 - u * u)
    yy = y_at(zc, -1.975, -1.90, True) - 0.012
    mouth.append([(x, yy, zc - 0.045 - 0.02 * (1 - u * u)), (x, yy - 0.006, zc - 0.03), (x, yy - 0.006, zc + 0.03),
                  (x, yy, zc + 0.045)])
mv = [Vector(p) for r in mouth for p in r]
pieces.append(((mv, grid_faces(9, 4)), 0))
strip = [[(0.46 * (-1 + 2 * t / 8), y_at(0.69 + 0.025 * (1 - (-1 + 2 * t / 8) ** 2), -1.975, -1.90, True) - 0.022, 0.69 + 0.025 * (1 - (-1 + 2 * t / 8) ** 2) + dz) for dz in (-0.006, 0.006)] for t in range(9)]
pieces.append((([Vector(p) for r in strip for p in r], grid_faces(9, 2)), 1))
# number plates: front on the bumper, rear on the tailgate, each in a black frame
zf, zr = 0.42, 0.74
yfp = S(-1.975, 0, 1).y - 0.012
yrp = y_at(zr, 1.90, 1.975, False) + 0.014
pieces.append((box((0, yfp, zf), (0.27, 0.006, 0.065)), 2))
pieces.append((box((0, yfp + 0.006, zf), (0.29, 0.004, 0.08)), 0))
pieces.append((box((0, yrp, zr), (0.17, 0.006, 0.08)), 2))
pieces.append((box((0, yrp - 0.006, zr), (0.19, 0.004, 0.095)), 0))
# hatch handle / light bar above the rear plate
pieces.append((box((0, y_at(0.86, 1.90, 1.975, False) + 0.008, 0.86), (0.22, 0.008, 0.018)), 1))
assemble('trim', pieces, [black(), chrome(), plate()], parent=chassis, sharp=40)

# ------------------------------------------------------------------------------------------------ door hardware
pieces_ch = []
for side, door in ((1, doors[P_DOOR_D]), (-1, doors[P_DOOR_P])):
    # mirror on the door, at the front corner of the window
    k = S(-0.66, 6.02, side)
    pc = [(ellipsoid(k + Vector((side * 0.13, 0.01, 0.075)), (0.09, 0.055, 0.055)), 0),
          (box(k + Vector((side * 0.04, 0.0, 0.03)), (0.045, 0.04, 0.025)), 1),
          (ellipsoid(k + Vector((side * 0.14, 0.05, 0.075)), (0.075, 0.012, 0.042), segs=10, rings=6), 1),
          (box(k + Vector((side * 0.17, -0.035, 0.06)), (0.035, 0.012, 0.008)), 2)]
    # front door handle
    h = S(-0.18, 5.55, side)
    pc.append((box(h + Vector((side * 0.008, 0, 0)), (0.012, 0.075, 0.014)), 1))
    assemble('mirror_l' if side > 0 else 'mirror_r', pc, [paint(), black(), lamp_a()],
             origin=world_loc(door), parent=door, sharp=60)
    # rear door handle
    h = S(0.55, 5.55, side)
    pieces_ch.append((box(h + Vector((side * 0.008, 0, 0)), (0.012, 0.075, 0.014)), 0))
assemble('handles_r', pieces_ch, [black()], parent=chassis)

# ------------------------------------------------------------------------------------------------ interior
DX = 0.36   # driver's seat centre (+X)
pieces = [(box((0, 0.10, 0.24), (0.72, 1.0, 0.02)), 0),             # floor
          (box((0, -0.05, 0.32), (0.09, 0.62, 0.07)), 0),           # centre tunnel / console
          (box((0, 1.52, 0.55), (0.70, 0.30, 0.02)), 0)]            # boot floor
for xc in (DX, -DX):
    cushion = [rounded_rect(xc, -0.03, z, 0.24, 0.25, r=0.4) for z in (0.28, 0.46, 0.52)]
    pieces.append((loft_rings(cushion), 0))
    back = [rounded_rect(xc, 0.25 + 0.14 * t, 0.50 + 0.58 * t, 0.24 - 0.04 * t * t, 0.07, r=0.6)
            for t in (0.0, 0.5, 0.85, 1.0)]
    pieces.append((loft_rings(back), 0))
    head = [rounded_rect(xc, 0.41 + 0.02 * t, 1.12 + 0.16 * t, 0.13, 0.05, r=0.6) for t in (0.0, 0.6, 1.0)]
    pieces.append((loft_rings(head), 0))
# rear bench
pieces.append((loft_rings([rounded_rect(0, 0.80, z, 0.66, 0.24, r=0.3) for z in (0.30, 0.48, 0.53)]), 0))
pieces.append((loft_rings([rounded_rect(0, 1.10 + 0.10 * t, 0.52 + 0.48 * t, 0.66, 0.07, r=0.4)
                           for t in (0.0, 0.6, 1.0)]), 0))
# dashboard: a soft rounded slab under the windscreen, with a dark instrument hood
dash = []
for t in range(7):
    x = -0.74 + 1.48 * t / 6
    dash.append([(x, -0.92, 0.66), (x, -0.56, 0.62), (x, -0.50, 0.74), (x, -0.58, 0.88), (x, -0.86, 0.94)])
pieces.append((([Vector(p) for r in dash for p in r], grid_faces(7, 5, wrap=True)), 0))
pieces.append((box((DX, -0.62, 0.90), (0.14, 0.06, 0.03)), 1))
assemble('interior', pieces, [interior(), black()], parent=chassis, sharp=60)

# steering wheel: rim and hub, tilted 22 degrees (matches the game's column axis), hub as origin
c = Vector((DX, -0.44, 0.86))
tilt = math.radians(22)
R = Matrix.Rotation(tilt, 3, 'X')
ring = []
for k in range(24):
    a = 2 * math.pi * k / 24
    rr = []
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.17 + 0.016 * math.cos(b)
        rr.append(c + R @ Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a))))
    ring.append(rr)
wv = [p for r in ring for p in r]
wf = grid_faces(24, 6, wrap=True) + [(23 * 6 + j, 23 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
pieces = [((wv, wf), 0), (tube(c + R @ Vector((0, -0.01, 0)), c + R @ Vector((0, 0.05, 0)), 0.055, 12), 0)]
for a in (0, math.pi, -math.pi / 2):
    d = Vector((math.cos(a), 0, math.sin(a)))
    pieces.append((tube(c + R @ (d * 0.05), c + R @ (d * 0.16), 0.012, 6), 0))
pieces.append((tube(c + R @ Vector((0, 0.05, 0)), c + R @ Vector((0, 0.30, 0)), 0.03, 8), 1))
assemble('steeringw', pieces, [black(), interior()], origin=c, parent=chassis, sharp=70)


# ------------------------------------------------------------------------------------------------ wheels

def build_wheel(name, yc, side, parent):
    centre = Vector((side * TW, yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(v + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    prof = [(-h + 0.012, 0.205), (-h - 0.002, 0.235), (-h + 0.002, 0.29), (-h + 0.012, 0.312), (-h + 0.03, WR),
            (-0.03, WR), (-0.026, WR - 0.006), (0.026, WR - 0.006), (0.03, WR),
            (h - 0.03, WR), (h - 0.012, 0.312), (h - 0.002, 0.29), (h + 0.002, 0.235), (h - 0.012, 0.205)]
    add(*revolve(prof, 32, side), 0)
    # rim: lip, barrel and a shallow dish
    add(*revolve([(h - 0.012, 0.205), (h - 0.004, 0.2), (h - 0.012, 0.188), (-h + 0.02, 0.188), (-h + 0.012, 0.205)],
                 32, side), 1)
    add(*revolve([(h - 0.012, 0.188), (h - 0.03, 0.18), (h - 0.035, 0.165)], 32, side), 1)
    add(*revolve([(h - 0.06, 0.16), (h - 0.06, 0.07)], 20, side), 2)            # dark back face behind the spokes
    add(*revolve([(h - 0.05, 0.068), (h - 0.03, 0.064), (h - 0.022, 0.045), (h - 0.02, 0.0)], 20, side), 1)  # hub
    # five spokes
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 2
        rings_ = []
        for r, wd, w in ((0.055, 0.028, h - 0.03), (0.17, 0.020, h - 0.035)):
            ca, sa = math.cos(a), math.sin(a)
            rad, tang = Vector((0, ca, sa)), Vector((0, -sa, ca))
            p = rad * r
            rings_.append([Vector((side * (w + 0.008), 0, 0)) + p + tang * wd,
                           Vector((side * (w + 0.008), 0, 0)) + p - tang * wd,
                           Vector((side * (w - 0.025), 0, 0)) + p - tang * wd,
                           Vector((side * (w - 0.025), 0, 0)) + p + tang * wd])
        verts = [v for r_ in rings_ for v in r_]
        faces = grid_faces(2, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (4, 5, 6, 7)]
        if side < 0:
            faces = [f[::-1] for f in faces]
        add(verts, faces, 1)
    # brake disc behind the spokes
    add(*revolve([(-0.02, 0.06), (-0.02, 0.15), (0.0, 0.15), (0.0, 0.06)], 20, side), 3)
    return mesh_object(name, V, F, [tyre(), rim(), black(), chrome()], FM, origin=centre, parent=parent, sharp=50)


for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    w = build_wheel(nm, yc, side, chassis)
    bm = bmesh.new(); bm.from_mesh(w.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(w.data); bm.free()

# ------------------------------------------------------------------------------------------------ stats, save, export
tris = 0
dg = bpy.context.evaluated_depsgraph_get()
lo, hi = Vector((1e9, 1e9, 1e9)), Vector((-1e9, -1e9, -1e9))
for ob in scene.objects:
    if ob.type == 'MESH':
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
        for v in ob.data.vertices:
            w = ob.matrix_world @ v.co
            lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
cd = chassis.dimensions
print(f'HATCH STATS tris={tris} body={cd.x:.3f}x{cd.y:.3f}x{cd.z:.3f} all={hi.x - lo.x:.3f}x{hi.y - lo.y:.3f}x'
      f'{hi.z - lo.z:.3f} zmin={lo.z:.4f} objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('HATCH OK ->', OUT)
