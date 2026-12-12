# A two-door American-style muscle coupe after the vehicle sheet (original design, no badges or logos):
# long flat bonnet with twin scoops, blunt upright nose with a full-width black grille and four round lamps,
# high shoulder, short notchback glasshouse, ducktail, full-width tail-lamp band, quad exhaust,
# dark-cherry paint with a satin-black bonnet / roof / boot lid, gunmetal five-split-spoke wheels, red calipers.
# Real size, front toward -Y, up +Z: 5.02 m long, 1.92 m wide, 1.45 m tall; axles at Y = -/+1.48.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/musclecar.py -- \
#       src/public/models/cars/musclecar.glb tools/blender/musclecar.blend
#
# Built like tools/blender/coupe.py: one lofted body surface S(y, s), arches cut with booleans, opening panels
# extracted with a dark shut line. Parts: chassis (root), door_dside_f, door_pside_f, bonnet, boot, lamps,
# grille, plates, exhaust, interior, steeringw, wheel_lf / wheel_rf / wheel_lr / wheel_rr, brakes.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/musclecar.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

L2 = 2.51                    # half length
WZ = 1.48                    # axle Y (front at -WZ)
YF, YR = -WZ, WZ
TRK = 0.835                  # half track
WR = 0.36                    # wheel radius
WW = 0.27                    # tyre width
ARCH = 0.405                 # wheel-arch radius


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, emit=0.0, alpha=1.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if emit:
        p.inputs['Emission Color'].default_value = srgb(hexc)
        p.inputs['Emission Strength'].default_value = emit
    if alpha < 1:
        p.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            m.blend_method = 'BLEND'
    MATS[name] = m
    return m


def paint():    return mat('paint', 0x4a0c14, 0.28, 0.55)
def satin():    return mat('satin_black', 0x111214, 0.42, 0.35)
def calip():    return mat('caliper_red', 0xb3150f, 0.35, 0.2)
def black():    return mat('trim_black', 0x0d0d0e, 0.55)
def glass():    return mat('glass', 0x18222a, 0.05, alpha=0.42)
def chrome():   return mat('chrome', 0xd8dbe0, 0.12, 1.0)
def lamp():     return mat('lamp_white', 0xf2f4fa, 0.15, emit=1.5)
def tail():     return mat('lamp_red', 0xc8120c, 0.2, emit=1.5)
def amber():    return mat('lamp_amber', 0xf08a10, 0.2, emit=1.0)
def tyre():     return mat('tyre', 0x161616, 0.9)
def rim():      return mat('rim', 0x4a4d52, 0.28, 1.0)
def interior(): return mat('interior', 0x1c1a19, 0.75)
def plate():    return mat('plate', 0xf2f2ee, 0.5)


# ------------------------------------------------------------------------------------------------ helpers (car.py)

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


# ------------------------------------------------------------------------------------------------ body surface
# keys along the car, nose (-2.51) to tail (+2.51): a blunt, upright nose and tail, slab sides
fW = curve([(-2.51, 0.86), (-2.50, 0.90), (-2.46, 0.935), (-2.3, 0.95), (-1.48, 0.962), (-0.8, 0.952),
            (0.0, 0.95), (0.8, 0.955), (1.48, 0.968), (2.2, 0.958), (2.44, 0.94), (2.50, 0.905),
            (2.51, 0.87)])                                                    # half width at the widest point
fF = curve([(-2.51, 0.30), (-2.47, 0.19), (-2.25, 0.165), (-1.9, 0.155), (1.9, 0.16), (2.3, 0.20),
            (2.46, 0.25), (2.51, 0.31)])                                     # floor
fS = curve([(-2.51, 0.56), (-2.4, 0.58), (-1.48, 0.60), (0.0, 0.60), (1.48, 0.62), (2.4, 0.63),
            (2.51, 0.62)])                                                   # height of the widest point
fD = curve([(-2.51, 0.84), (-2.49, 0.88), (-2.4, 0.905), (-1.8, 0.925), (-1.0, 0.94), (-0.4, 0.95),
            (0.5, 0.97), (1.4, 0.995), (2.2, 1.005), (2.46, 1.0), (2.51, 0.97)])   # shoulder line
fC = curve([(-2.51, 0.87), (-2.49, 0.93), (-2.42, 0.965), (-2.0, 0.985), (-1.2, 1.0), (-0.82, 1.012),
            (-0.70, 1.04), (-0.45, 1.17), (-0.15, 1.35), (0.10, 1.425), (0.40, 1.445), (0.80, 1.435),
            (1.05, 1.39), (1.35, 1.24), (1.62, 1.10), (1.82, 1.065), (2.2, 1.065), (2.40, 1.09),
            (2.47, 1.11), (2.51, 1.02)])                                     # centre-line top
fCab = curve([(-0.82, 0.0), (-0.68, 1.0), (1.55, 1.0), (1.80, 0.0)])         # 1 where there is a glasshouse
fGR = curve([(-0.68, 0.76), (-0.3, 0.70), (0.2, 0.66), (0.8, 0.65), (1.3, 0.64), (1.80, 0.62)])


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.80, zF)
    C = (W * 0.975, zF + (zS - zF) * 0.5)
    D = (W, zS)
    E = (W * 0.995, zS + (zD - zS) * 0.72)
    F = (W * 0.945, zD)
    Kd = (W * 0.62, zC + (zD - zC) * 0.40)
    Kc = (min(0.80, W * 0.87), zD + 0.015)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.30, zC + (zD - zC) * 0.08)
    Lc = (min(fGR(y), K[0] - 0.05), K[1] + (zC - K[1]) * 0.88)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
S_VALUES = [0, 0.5, 1, 1.33, 1.67, 2, 2.33, 2.67, 3, 3.33, 3.67, 4, 4.33, 4.67, 5, 5.5, 6, 6.08, 6.22, 6.36, 6.5,
            6.64, 6.78, 6.92, 7, 7.08, 7.4, 7.7, 8]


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
    out = Vector((c.x, 0, c.z - 0.6))
    if n.dot(out) < 0:
        n = -n
    return n.normalized() if n.length > 1e-9 else out.normalized()


NST = 160
STATIONS = []
for j in range(NST + 1):
    t = j / NST
    f = 0.45 * t + 0.55 * (0.5 - 0.5 * math.cos(math.pi * t))
    STATIONS.append(-L2 + 2 * L2 * f)

# ------------------------------------------------------------------------------------------------ parts
P_CHASSIS, P_BONNET, P_BOOT, P_DOOR_D, P_DOOR_P, P_GLASS, P_WIN_D, P_WIN_P = range(8)
Y_DOOR0, Y_DOOR1 = -0.74, 0.74
Y_BON0, Y_BON1 = -2.44, -0.84
Y_BOOT0, Y_BOOT1 = 1.86, 2.46


def a_pillar(s):      # front edge of the side glass, following the raked A-pillar
    return -0.62 + (s - 6.0) * 0.55


def c_pillar(s):      # rear edge of the quarter glass, following the sloping C-pillar
    return 1.45 - (s - 6.0) * 0.55


def classify(y, s, x):
    side = 1 if x >= 0 else -1
    if Y_BON0 < y < Y_BON1 and s > 6.0:
        return P_BONNET
    if -0.70 < y < 0.06 and s > 7.08:
        return P_GLASS                       # windscreen
    if 1.06 < y < 1.66 and s > 7.08:
        return P_GLASS                       # rear screen
    if Y_BOOT0 < y < Y_BOOT1 and s > 6.0:
        return P_BOOT
    if 6.08 < s < 6.92:
        if a_pillar(s) < y < 0.68:
            return P_WIN_D if side > 0 else P_WIN_P
        if 0.78 < y < c_pillar(s):
            return P_GLASS                   # quarter window
    if Y_DOOR0 < y < Y_DOOR1 and 1.6 < s < 6.0:
        return P_DOOR_D if side > 0 else P_DOOR_P
    return P_CHASSIS


M_PAINT, M_BLACK, M_GLASS, M_SATIN = range(4)


def surface_material(y, s, part):
    if part in (P_GLASS, P_WIN_D, P_WIN_P):
        return M_GLASS
    if s < 1.0:
        return M_BLACK                                   # underside
    if 6.0 < s < 7.08 and -0.72 < y < 1.72 and part == P_CHASSIS and fCab(y) > 0.5:
        return M_BLACK                                   # window surrounds / pillar trims
    if part in (P_BONNET, P_BOOT) or (s > 7.0 and -0.75 < y < 1.75):
        return M_SATIN                                   # satin-black bonnet, roof and boot lid
    if y < -2.47 and 3.0 < s < 5.2:
        return M_BLACK                                   # recessed full-width grille / lamp bay
    if y < -2.45 and 1.0 < s < 2.4:
        return M_BLACK                                   # front lower intake
    if y > 2.46 and 1.0 < s < 2.6:
        return M_BLACK                                   # rear diffuser
    if y > 2.49 and 4.1 < s < 5.3:
        return M_BLACK                                   # tail-lamp bay
    if 1.4 < s < 1.9 and -1.0 < y < 1.0:
        return M_BLACK                                   # side skirt
    return M_PAINT


def build_body():
    ring = len(S_VALUES)
    full = ring * 2 - 2
    order = [(s, 1) for s in S_VALUES] + [(s, -1) for s in reversed(S_VALUES[1:-1])]
    verts = []
    for y in STATIONS:
        for s, side in order:
            verts.append(S(y, s, side))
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
            p = classify(y, s, cx)
            parts.append(p)
            fm.append(surface_material(y, s, p))
    for a, flip in ((0, False), (len(STATIONS) - 1, True)):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            f = (c, a * full + (k + 1) % full, a * full + k)
            faces.append(f[::-1] if flip else f)
            parts.append(P_CHASSIS)
            fm.append(M_BLACK if a == 0 else M_PAINT)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (paint(), black(), glass(), satin()):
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
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    return ob


def cut_arches(body):
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=ARCH, radius2=ARCH,
                                  depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.64 + 0.45), yc, WR + 0.015))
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


def extract(src, keep, name, origin=None, parent=None, offset=0.0, shrink=0.0):
    bm = bmesh.new(); bm.from_mesh(src.data)
    layer = bm.faces.layers.int.get('part')
    dead = [f for f in bm.faces if not keep(f, layer)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    if shrink:
        moves = {}
        for v in [v for v in bm.verts if v.is_boundary]:
            inner = [e.other_vert(v) for e in v.link_edges if not e.is_boundary]
            if inner:
                d = sum((u.co for u in inner), Vector()) / len(inner) - v.co
                if d.length > 1e-6:
                    moves[v] = d.normalized() * min(shrink, d.length * 0.6)
        for v, d in moves.items():
            v.co += d
    if offset:
        bm.normal_update()
        for v in bm.verts:
            v.co += v.normal * offset
    o = Vector(origin) if origin else Vector((0, 0, 0))
    for v in bm.verts:
        v.co -= o
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in src.data.materials:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob, parent)


def patch(name, y0, y1, s0, s1, off, mats, ny=12, ns=6, side=1, parent=None, face_mat=None):
    """a sheet lying on the body S(y, s), pushed out by off (lamps)"""
    s0f = s0 if callable(s0) else (lambda y, v=s0: v)
    s1f = s1 if callable(s1) else (lambda y, v=s1: v)
    verts = []
    for a in range(ny + 1):
        y = y0 + (y1 - y0) * a / ny
        for b in range(ns + 1):
            s = s0f(y) + (s1f(y) - s0f(y)) * b / ns
            verts.append(S(y, s, side) + normal(y, s, side) * off)
    faces = grid_faces(ny + 1, ns + 1)
    p = verts[faces[0][0]]; n = (verts[faces[0][1]] - p).cross(verts[faces[0][3]] - p)
    if n.dot(normal(y0, s0f(y0), side)) < 0:
        faces = [f[::-1] for f in faces]
    fmats = [face_mat(i, ns) for i in range(len(faces))] if face_mat else None
    return mesh_object(name, verts, faces, mats, fmats, parent=parent)


# ------------------------------------------------------------------------------------------------ shapes

def revolve(profile, segs, side):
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
    verts = []
    for p in (a, b):
        for k in range(segs):
            t = 2 * math.pi * k / segs
            verts.append(p + (u * math.cos(t) + v * math.sin(t)) * r)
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
            vs.append(c + Vector((r[0] * math.sin(th) * math.cos(ph), r[1] * math.sin(th) * math.sin(ph),
                                  r[2] * math.cos(th))))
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


def rounded_rect(cx, cy, cz, hw, hh, axis, n=4, r=0.3):
    """rounded rectangle ring in the plane normal to axis ('x', 'y' or 'z')"""
    pts = []
    rr = min(hw, hh) * r
    for ux, uz, a0 in [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180),
                       (hw - rr, -hh + rr, 270)]:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            u, w = ux + rr * math.cos(a), uz + rr * math.sin(a)
            pts.append((cx + u, cy, cz + w) if axis == 'y' else (cx, cy + u, cz + w) if axis == 'x'
                       else (cx + u, cy + w, cz))
    return pts


def slab(cx, cy, cz, hw, hh, depth, axis='y', r=0.3):
    """a rounded-rectangle plate, depth along the axis"""
    d = Vector((0, depth / 2, 0)) if axis == 'y' else Vector((depth / 2, 0, 0))
    a = [Vector(p) - d for p in rounded_rect(cx, cy, cz, hw, hh, axis, r=r)]
    b = [Vector(p) + d for p in rounded_rect(cx, cy, cz, hw, hh, axis, r=r)]
    return loft_rings([a, b])


def assemble(name, pieces, mats, origin=None, parent=None, sharp=40):
    V, F, FM = [], [], []
    for (verts, faces), mi in pieces:
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))
    return mesh_object(name, V, F, mats, FM, origin=origin, parent=parent, sharp=sharp)


def join_into(target, others):
    bpy.ops.object.select_all(action='DESELECT')
    for o in others:
        o.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.join()
    return target


# ------------------------------------------------------------------------------------------------ wheels

def build_wheel(name, yc, side, parent):
    centre = Vector((side * TRK, yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(v + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    RR = 0.27                                            # rim radius (20 in)
    prof = [(-h + 0.012, RR), (-h + 0.002, RR + 0.02), (-h - 0.004, RR + 0.05), (-h + 0.006, WR - 0.015),
            (-h + 0.03, WR), (h - 0.03, WR), (h - 0.006, WR - 0.015), (h + 0.004, RR + 0.05),
            (h - 0.002, RR + 0.02), (h - 0.012, RR)]
    add(*revolve(prof, 48, side), 0)
    # rim: polished lip, barrel, deep dish toward the hub
    add(*revolve([(h - 0.012, RR), (h - 0.004, RR - 0.008), (h - 0.014, RR - 0.02), (h - 0.035, RR - 0.024),
                  (-h + 0.02, RR - 0.024), (-h + 0.012, RR)], 48, side), 1)
    add(*revolve([(-0.03, RR - 0.024), (-0.03, 0.0)], 24, side), 2)
    # hub and centre cap
    add(*revolve([(h - 0.08, 0.075), (h - 0.05, 0.072), (h - 0.035, 0.055), (h - 0.03, 0.025), (h - 0.03, 0.0)], 20,
                 side), 1)
    # five split spokes (ten arms), slightly concave toward the hub
    for k in range(10):
        a = 2 * math.pi * (k // 2) / 5 + (0.13 if k % 2 else -0.13)
        ring = []
        for r, w, wd in ((0.07, h - 0.05, 0.020), (0.16, h - 0.042, 0.016), (RR - 0.018, h - 0.03, 0.019)):
            c, s_ = math.cos(a), math.sin(a)
            tang = Vector((0, -s_, c)); rad = Vector((0, c, s_))
            p = rad * r
            ring.append([Vector((side * (w + 0.013), 0, 0)) + p + tang * wd,
                         Vector((side * (w + 0.013), 0, 0)) + p - tang * wd,
                         Vector((side * (w - 0.013), 0, 0)) + p - tang * wd,
                         Vector((side * (w - 0.013), 0, 0)) + p + tang * wd])
        verts = [v for r_ in ring for v in r_]
        faces = grid_faces(3, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (8, 9, 10, 11)]
        if side < 0:
            faces = [f[::-1] for f in faces]
        add(verts, faces, 1)
    # lug nuts
    for k in range(5):
        a = 2 * math.pi * k / 5 + math.pi / 5
        p = Vector((0, math.cos(a) * 0.05, math.sin(a) * 0.05))
        vs, fs = tube(Vector((side * (h - 0.06), 0, 0)) + p, Vector((side * (h - 0.035), 0, 0)) + p, 0.009, 6)
        add(vs, fs, 1)
    return mesh_object(name, V, F, [tyre(), rim(), black()], FM, origin=centre, parent=parent, sharp=50)


# ------------------------------------------------------------------------------------------------ build

body = build_body()
cut_arches(body)

M_GAP = M_BLACK
chassis = extract(body, lambda f, L: f[L] not in (P_WIN_D, P_WIN_P), 'chassis')
bm = bmesh.new(); bm.from_mesh(chassis.data)
L = bm.faces.layers.int.get('part')
for f in bm.faces:
    if f[L] in (P_BONNET, P_BOOT, P_DOOR_D, P_DOOR_P):
        f.material_index = M_GAP                         # shut lines: dark under the opening panels
bm.to_mesh(chassis.data); bm.free()

hinges = {P_DOOR_D: S(Y_DOOR0 + 0.02, 4.2, 1), P_DOOR_P: S(Y_DOOR0 + 0.02, 4.2, -1),
          P_BONNET: Vector((0, Y_BON1, fC(Y_BON1))), P_BOOT: Vector((0, Y_BOOT0, fC(Y_BOOT0)))}
bonnet = extract(body, lambda f, L: f[L] == P_BONNET, 'bonnet', hinges[P_BONNET], chassis, 0.003, 0.004)
boot = extract(body, lambda f, L: f[L] == P_BOOT, 'boot', hinges[P_BOOT], chassis, 0.003, 0.004)
door_d = extract(body, lambda f, L: f[L] in (P_DOOR_D, P_WIN_D), 'door_dside_f', hinges[P_DOOR_D], chassis,
                 0.003, 0.004)
door_p = extract(body, lambda f, L: f[L] in (P_DOOR_P, P_WIN_P), 'door_pside_f', hinges[P_DOOR_P], chassis,
                 0.003, 0.004)
bpy.data.meshes.remove(body.data)

# cabin liner: dark inside of the glasshouse (the paint is seen from inside through the glass otherwise)
ys = [y for y in STATIONS if -0.76 < y < 1.82]
order = [(s_, 1) for s_ in S_VALUES] + [(s_, -1) for s_ in reversed(S_VALUES[1:-1])]
SL = [s_ for s_ in S_VALUES if s_ >= 4.0]
lv, lf = [], []
for y in ys:
    for s_, side in [(s_, 1) for s_ in reversed(SL)] + [(s_, -1) for s_ in SL[1:]]:
        lv.append(S(y, s_, side) - normal(y, s_, side) * 0.025)
n = 2 * len(SL) - 1
lo = [(s_, 1) for s_ in reversed(SL)] + [(s_, -1) for s_ in SL[1:]]
for a in range(len(ys) - 1):
    for k in range(n - 1):
        part = classify((ys[a] + ys[a + 1]) / 2, (lo[k][0] + lo[k + 1][0]) / 2, lo[k][1])
        if part not in (P_GLASS, P_WIN_D, P_WIN_P):
            lf.append((a * n + k, a * n + k + 1, (a + 1) * n + k + 1, (a + 1) * n + k))
mesh_object('cabin_liner', lv, lf, [interior()], parent=chassis)

def top_z(y, x):
    """height of the upper body surface above (x, y)"""
    best, bz = 9.0, 0.0
    for i in range(161):
        q = S(y, 5.0 + 3.0 * i / 160)
        if abs(q.x - abs(x)) < best:
            best, bz = abs(q.x - abs(x)), q.z
    return bz


def disc(c, r, axis_y=-1, segs=24, depth=0.01):
    """a flat round lens facing -Y (axis_y=-1) or +Y"""
    c = Vector(c)
    rings = []
    for d in (0.0, depth):
        rings.append([c + Vector((r * math.cos(2 * math.pi * k / segs), axis_y * d,
                                  r * math.sin(2 * math.pi * k / segs))) for k in range(segs)])
    return loft_rings(rings)


yN, yT = -L2, L2
# ---- nose: body-colour bumper below the black grille bay, quad round lamps with halo rings, splitter
pieces = [(slab(0, yN + 0.03, 0.47, 0.86, 0.11, 0.07, 'y', r=0.45), 0),          # bumper bar
          (slab(0, yN + 0.035, 0.86, 0.86, 0.025, 0.07, 'y', r=0.5), 0)]         # bonnet lip over the grille
assemble('bumper_f', pieces, [paint()], parent=chassis, sharp=50)
pieces = [(slab(0, yN - 0.006, 0.715, 0.82, 0.125, 0.02, 'y', r=0.35), 0)]       # grille panel
for i in range(5):                                                               # horizontal grille bars
    pieces.append((box((0, yN - 0.018, 0.64 + 0.036 * i), (0.30, 0.004, 0.004)), 1))
pieces.append((slab(0, yN - 0.006, 0.33, 0.55, 0.06, 0.03, 'y', r=0.5), 0))      # lower intake
pieces.append((box((0, yN - 0.01, 0.205), (0.86, 0.06, 0.012)), 0))              # splitter lip
for side in (1, -1):                                                             # bumper brake-duct openings
    pieces.append((slab(side * 0.70, yN + 0.004, 0.44, 0.09, 0.05, 0.03, 'y', r=0.6), 0))
assemble('grille', pieces, [black(), chrome()], parent=chassis, sharp=60)
lamps = []
for side in (1, -1):
    for xc in (0.50, 0.70):
        c = (side * xc, yN - 0.02, 0.72)
        lamps += [(disc(c, 0.072, depth=0.012), 1),                                   # chrome bezel
                  (disc((c[0], c[1] - 0.012, c[2]), 0.062, depth=0.004), 2),         # halo ring
                  (disc((c[0], c[1] - 0.016, c[2]), 0.046, depth=0.004), 0)]         # lamp
assemble('headlights', lamps, [lamp(), chrome(), mat('halo', 0xe8f2ff, 0.1, emit=4.0)], parent=chassis,
         sharp=60)
assemble('plate_f', [(box((0, yN - 0.012, 0.47), (0.24, 0.006, 0.055)), 0)], [plate()], parent=chassis)

# ---- tail: full-width lamp band in a black bay, reversing lamps, plate, diffuser, quad exhaust, ducktail lip
pieces = [(slab(0, yT + 0.004, 0.90, 0.80, 0.075, 0.03, 'y', r=0.5), 0)]
assemble('tail_bay', pieces, [black()], parent=chassis)
pieces = []
for side in (1, -1):
    pieces.append((slab(side * 0.46, yT + 0.022, 0.90, 0.30, 0.04, 0.01, 'y', r=0.7), 0))   # lamp band
    pieces.append((slab(side * 0.10, yT + 0.022, 0.90, 0.06, 0.03, 0.01, 'y', r=0.7), 1))   # reversing
assemble('taillights', pieces, [tail(), lamp()], parent=chassis)
assemble('plate_r', [(box((0, yT + 0.012, 0.62), (0.24, 0.006, 0.055)), 0),
                     (box((0, yT + 0.004, 0.62), (0.26, 0.006, 0.07)), 1)], [plate(), black()], parent=chassis)
pieces = [(box((0, yT - 0.05, 0.30), (0.80, 0.09, 0.06)), 1)]                     # diffuser
for side in (1, -1):
    for xc in (0.40, 0.54):
        pieces.append((tube((side * xc, yT - 0.16, 0.31), (side * xc, yT + 0.06, 0.31), 0.042, 20), 0))
        pieces.append((tube((side * xc, yT - 0.15, 0.31), (side * xc, yT + 0.065, 0.31), 0.034, 20), 1))
assemble('exhaust', pieces, [chrome(), black()], parent=chassis)

# ---- twin bonnet scoops (on the bonnet so they lift with it)
pieces = []
for side in (1, -1):
    xc = side * 0.34
    rings = []
    for t in range(9):
        y = -2.05 + 0.75 * t / 8
        hgt = 0.055 * math.sin(math.pi * min(1.0, (t + 0.6) / 8.6)) ** 0.6
        z0 = top_z(y, xc) - 0.01
        rings.append(rounded_rect(xc, y, z0 + hgt * 0.5, 0.16 - 0.02 * t / 8, max(hgt * 0.5, 0.004), 'x', r=0.5)
                     if False else
                     [(xc + px, y, z0 + pz) for px, pz in
                      [(-0.16, 0.0), (-0.15, hgt * 0.7), (-0.12, hgt), (0.12, hgt), (0.15, hgt * 0.7), (0.16, 0.0)]])
    vs, fs = loft_rings(rings, cap=True)
    pieces.append(((vs, fs), 0))
    # dark intake mouth on the front face of each scoop
    y0 = -2.05
    pieces.append((box((xc, y0 - 0.004, top_z(y0 + 0.1, xc) + 0.022), (0.11, 0.006, 0.014)), 1))
scoop = assemble('scoops', pieces, [satin(), black()], sharp=40)
bm = bmesh.new(); bm.from_mesh(scoop.data)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(scoop.data); bm.free()
join_into(bonnet, [scoop])

# ---- pillar trims: dark strips along the raked A- and C-pillars, so the glass edges read as clean lines
for side in (1, -1):
    for edge, inward in ((a_pillar, -1), (c_pillar, 1)):
        vs = []
        n = 10
        for i in range(n + 1):
            s_ = 6.0 + 1.04 * i / n
            y = edge(s_)
            for dy in (-0.045 * inward + 0.0, 0.05 * inward):
                yy = y + dy
                vs.append(S(yy, s_, side) + normal(yy, s_, side) * 0.006)
        fs = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(n)]
        ob = mesh_object('pillar_trim', vs, fs, [black()], parent=chassis)
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bm.normal_update()
        c0 = sum((v.co for v in bm.verts), Vector()) / len(bm.verts)
        if sum(f.normal.x for f in bm.faces) * side < 0:
            for f in bm.faces:
                f.normal_flip()
        bm.to_mesh(ob.data); bm.free()

# ---- fuel filler on the right rear quarter
fp = S(1.95, 5.0, -1)
assemble('fuel_cap', [(tube(fp + Vector((0.004, 0, 0)), fp + Vector((-0.012, 0, 0)), 0.055, 24), 0)],
         [chrome()], parent=chassis)

# ---- brakes: discs and red calipers inside the wheels (fixed to the body)
pieces = []
for yc in (YF, YR):
    for side in (1, -1):
        c = Vector((side * (TRK - 0.06), yc, WR))
        pieces.append((tube(c - Vector((side * 0.012, 0, 0)), c + Vector((side * 0.012, 0, 0)), 0.19, 32), 0))
        cp = c + Vector((side * 0.02, -0.12 if yc < 0 else 0.12, 0.10))
        pieces.append((box(cp, (0.035, 0.06, 0.09)), 1))
assemble('brakes', pieces, [mat('disc', 0x7a7c80, 0.35, 0.9), calip()], parent=chassis, sharp=50)

# ---- mirrors (joined into the doors below)
mirrors = []
for side, door in ((1, door_d), (-1, door_p)):
    k = S(-0.52, 6.05, side)
    pieces = [(ellipsoid(k + Vector((side * 0.13, 0.02, 0.07)), (0.085, 0.055, 0.045)), 0),
              (box(k + Vector((side * 0.045, 0.03, 0.03)), (0.045, 0.014, 0.025)), 1),
              (ellipsoid(k + Vector((side * 0.13, 0.055, 0.07)), (0.07, 0.012, 0.033)), 2)]
    mirrors.append(assemble('mirror', pieces, [paint(), black(), chrome()], sharp=60))
join_into(door_d, [mirrors[0]])
join_into(door_p, [mirrors[1]])
# door handles: small dark recesses near the rear of each door
for side, door in ((1, door_d), (-1, door_p)):
    hp = S(0.50, 5.0, side) + Vector((side * 0.002, 0, 0))
    h = assemble('handle', [(box(hp, (0.008, 0.075, 0.014)), 0)], [black()])
    join_into(door, [h])

# ---- interior: floor, 2+2 seats, dashboard, centre console, steering wheel
pieces = [(box((0, 0.35, 0.21), (0.74, 1.05, 0.02)), 0),
          (box((0, -0.1, 0.27), (0.10, 0.55, 0.08)), 0)]                 # tunnel / console
for xc in (0.38, -0.38):
    cushion = [rounded_rect(xc, 0.12, z, 0.21, 0.25, 'z', r=0.4) for z in (0.24, 0.32, 0.36)]
    pieces.append((loft_rings(cushion), 0))
    back = [rounded_rect(xc, 0.38 + 0.18 * t, 0.32 + 0.62 * t, 0.21 - 0.06 * t * t, 0.07, 'z', r=0.6)
            for t in (0.0, 0.35, 0.7, 1.0)]
    pieces.append((loft_rings(back), 0))
    rear = [rounded_rect(xc * 0.95, 0.95, z, 0.2, 0.2, 'z', r=0.4) for z in (0.24, 0.36)]
    pieces.append((loft_rings(rear), 0))
    rb = [rounded_rect(xc * 0.95, 1.20 + 0.15 * t, 0.36 + 0.45 * t, 0.19, 0.06, 'z', r=0.6) for t in (0.0, 1.0)]
    pieces.append((loft_rings(rb), 0))
dash = []
for t in range(7):
    x = -0.78 + 1.56 * t / 6
    dash.append([(x, -0.66, 0.56), (x, -0.40, 0.60), (x, -0.33, 0.72), (x, -0.44, 0.80), (x, -0.68, 0.80)])
pieces.append(((([Vector(p) for r in dash for p in r]), grid_faces(7, 5, wrap=True)), 0))
pieces.append((box((0.38, -0.46, 0.79), (0.14, 0.04, 0.025)), 1))     # instrument hood
assemble('interior', pieces, [interior(), black()], parent=chassis, sharp=60)

c = Vector((0.38, -0.29, 0.72))
tilt = math.radians(24)
wv = []
for k in range(24):
    a = 2 * math.pi * k / 24
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.18 + 0.016 * math.cos(b)
        p = Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a)))
        p = Vector((p.x, p.y * math.cos(tilt) - p.z * math.sin(tilt), p.y * math.sin(tilt) + p.z * math.cos(tilt)))
        wv.append(c + p)
wf = grid_faces(24, 6, wrap=True) + [(23 * 6 + j, 23 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
spoke = box(c + Vector((0, 0.005, -0.09)), (0.02, 0.012, 0.09))
hub = tube(c + Vector((0, 0.07, -0.025)), c, 0.05, 16)
assemble('steeringw', [((wv, wf), 0), (hub, 0), (spoke, 0)], [black()], origin=c, parent=chassis, sharp=70)

# the muscle car sits taller than the coupe the cabin came from: lift seats, dash and wheel to its roof
for nm in ('interior', 'steeringw'):
    bpy.data.objects[nm].location.z += 0.09

# ---- wheels
for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, side, chassis)

# ---- tidy: outward normals on the closed small parts, crease angle on the body panels
skip = ('chassis', 'bonnet', 'boot', 'door_dside_f', 'door_pside_f', 'cabin_liner') + \
       ('pillar_trim',)
for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    if ob.name not in skip and not ob.name.startswith('pillar_trim'):
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data); bm.free()
    if ob.name in skip[:5]:
        ob.data.set_sharp_from_angle(angle=math.radians(55))
    if 'part' in ob.data.attributes:
        ob.data.attributes.remove(ob.data.attributes['part'])
# the liner faces inward
me = bpy.data.objects['cabin_liner'].data
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bm.to_mesh(me); bm.free()
bpy.context.view_layer.update()
lin = bpy.data.objects['cabin_liner']
up = sum(1 for p in me.polygons if p.normal.z > 0.5 and p.center.z + world_loc(lin).z > 1.0)
dn = sum(1 for p in me.polygons if p.normal.z < -0.5 and p.center.z + world_loc(lin).z > 1.0)
if up > dn:
    me.flip_normals()

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH' and not ob.hide_render:
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
print(f'MUSCLE STATS tris={tris} objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('MUSCLE OK ->', OUT)
