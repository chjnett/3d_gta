# A generic Korean mid-size four-door sedan (traffic car for the SEOUL game): three-box shape, long bonnet, raked
# windscreen, upright grille, slim LED-style lamps. Original design, no badges.
#   * metres, 1:1 - 4.60 m long, 1.80 m wide (body), 1.45 m tall, 2.80 m wheelbase, 0.68 m x 0.22 m wheels
#   * front toward -Y, up +Z, no rotation / scale on any object, no parenting
#   * named parts: body, glass, lamps, interior, door_dside_f / door_pside_f (panel + window + mirror + handle,
#     origin on the front hinge line), door_dside_r / door_pside_r, bonnet, boot, steeringw (origin on the hub),
#     wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on the axle)
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/sedan.py -- \
#       src/public/models/cars/sedan.glb tools/blender/sedan.blend
#
# Same approach as car.py: one lofted closed body surface S(y, s) through nine section control points, wheel
# arches cut with booleans, panels and glass cut along station / section lines; lamps, grille and plates are
# sheets projected onto the body with ray casts.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/sedan.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

HL = 2.30                    # half length
YF, YR = -1.40, 1.40         # axles (wheelZ 1.40)
WR = 0.34                    # wheel radius
WW = 0.22                    # tyre width
TRK = 0.80                   # wheel centre |x|
ARCH = 0.372                 # arch radius


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, alpha=1.0, cull=False):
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
    m.use_backface_culling = cull
    MATS[name] = m
    return m


def paint():    return mat('paint', 0x808387, 0.3, 0.35, cull=True)
def black():    return mat('trim_black', 0x0d0d0e, 0.55)
def glass():    return mat('glass', 0x141a21, 0.04, alpha=0.62)
def lamp():     return mat('lamp_white', 0xeef2f8, 0.12, 0.3)
def red():      return mat('lamp_red', 0xb3140f, 0.22)
def amber():    return mat('lamp_amber', 0xe8900f, 0.25)
def chrome():   return mat('chrome', 0xd2d5da, 0.14, 1.0)
def rim():      return mat('rim', 0xa9adb3, 0.3, 1.0)
def tyre():     return mat('tyre', 0x161616, 0.9)
def inter():    return mat('interior', 0x26262a, 0.8)
def plate():    return mat('plate', 0xf0f0ee, 0.5)


# ------------------------------------------------------------------------------------------------ helpers

def clamp(x, a=0.0, b=1.0):
    return a if x < a else b if x > b else x


def smooth(a, b, x):
    t = clamp((x - a) / (b - a))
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


def link(ob):
    scene.collection.objects.link(ob)
    return ob


def mesh_object(name, verts, faces, mats, face_mats=None, origin=None, sharp=None, smooth_shade=True):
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
        p.use_smooth = smooth_shade
    if sharp:
        me.set_sharp_from_angle(angle=math.radians(sharp))
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob)


def grid_faces(rows, cols, wrap=False):
    faces = []
    span = cols if wrap else cols - 1
    for a in range(rows - 1):
        for k in range(span):
            k2 = (k + 1) % cols
            faces.append((a * cols + k, a * cols + k2, (a + 1) * cols + k2, (a + 1) * cols + k))
    return faces


def assemble(name, pieces, mats, origin=None, sharp=40):
    V, F, FM = [], [], []
    for (verts, faces), mi in pieces:
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))
    return mesh_object(name, V, F, mats, FM, origin=origin, sharp=sharp)


def box(c, h):
    c, h = Vector(c), Vector(h)
    vs = [c + Vector((sx * h.x, sy * h.y, sz * h.z)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    fs = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return vs, fs


def ellipsoid(c, r, segs=14, rings=8):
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


def rounded_rect(cx, cy, cz, hw, hh, n=4, r=0.35):
    """a rounded rectangle ring, horizontal (hw along X, hh along Y)"""
    pts = []
    rr = min(hw, hh) * r
    for ux, uy, a0 in [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)]:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            pts.append((cx + ux + rr * math.cos(a), cy + uy + rr * math.sin(a), cz))
    return pts


def recalc(ob, flip=False):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if flip:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


def join(target, others):
    bpy.ops.object.select_all(action='DESELECT')
    for o in others:
        o.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.join()
    return target


# ------------------------------------------------------------------------------------------------ the body surface
# keys along the car, front (-2.30) to tail (+2.30)
fW = curve([(-2.30, 0.67), (-2.285, 0.765), (-2.25, 0.825), (-2.15, 0.862), (-1.9, 0.886), (-1.4, 0.90),
            (-0.9, 0.895), (0.0, 0.888), (0.9, 0.895), (1.4, 0.90), (1.95, 0.888), (2.15, 0.868), (2.25, 0.835),
            (2.285, 0.78), (2.30, 0.69)])                                    # half width at the widest point
fF = curve([(-2.30, 0.33), (-2.28, 0.27), (-2.24, 0.23), (-2.1, 0.20), (-1.75, 0.175), (1.75, 0.175), (2.1, 0.22),
            (2.24, 0.26), (2.28, 0.30), (2.30, 0.36)])                                     # floor
fS = curve([(-2.30, 0.50), (-2.2, 0.52), (-1.4, 0.55), (0.0, 0.56), (1.4, 0.58), (2.2, 0.60), (2.30, 0.60)])
fD = curve([(-2.30, 0.64), (-2.29, 0.695), (-2.27, 0.735), (-2.24, 0.765), (-2.15, 0.79), (-1.8, 0.825),
            (-1.4, 0.845), (-1.01, 0.875), (-0.5, 0.925), (0.0, 0.945), (0.6, 0.965), (1.2, 0.99), (1.6, 1.005), (2.1, 1.015),
            (2.22, 1.005), (2.265, 0.975), (2.29, 0.91), (2.30, 0.84)])        # shoulder / beltline
fC = curve([(-2.30, 0.64), (-2.29, 0.70), (-2.27, 0.745), (-2.24, 0.775), (-2.15, 0.80), (-1.9, 0.835),
            (-1.5, 0.88), (-1.02, 0.935), (-0.96, 0.96), (-0.70, 1.11), (-0.45, 1.265), (-0.18, 1.39), (0.15, 1.45), (0.5, 1.44),
            (0.75, 1.395), (1.0, 1.29), (1.22, 1.165), (1.40, 1.075), (1.6, 1.05), (2.0, 1.05), (2.18, 1.045),
            (2.24, 1.03), (2.27, 1.0), (2.29, 0.93), (2.30, 0.84)])        # centre top
fCab = curve([(-1.28, 0.0), (-0.97, 1.0), (1.36, 1.0), (1.50, 0.0)])         # 1 where there is a glasshouse
fGR = curve([(-1.0, 0.75), (-0.6, 0.71), (-0.2, 0.68), (0.4, 0.67), (0.9, 0.665), (1.25, 0.645), (1.5, 0.60)])


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), clamp(fCab(y))
    A = (0.0, zF)
    B = (W * 0.80, zF)
    C = (W * 0.975, zF + (zS - zF) * 0.5)
    D = (W, zS)
    E = (W * 0.978, zS + (zD - zS) * 0.72)
    F = (W * 0.90, zD)
    Kd = (W * 0.62, zC + (zD - zC) * 0.42)
    gB = min(0.775, W * 0.87)
    Kc = (gB, zD + 0.012)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.30, zC + (zD - zC) * 0.08)
    Lc = (min(fGR(y), K[0] - 0.05), K[1] + (zC - K[1]) * 0.87)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
S_VALUES = [0, 0.5, 1, 1.4, 1.7, 2.0, 2.5, 3, 3.35, 3.7, 4, 4.35, 4.7, 5, 5.5, 5.88, 5.96, 6.1, 6.3, 6.5, 6.7, 6.9,
            7.0, 7.1, 7.3, 7.55, 7.8, 8.0]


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


# stations: fine at the rounded nose and tail, every ~6.5 cm elsewhere, and on every shut / glass line
END = [0.0, 0.004, 0.01, 0.019, 0.03, 0.05, 0.075, 0.105, 0.14, 0.18, 0.22]
KEYS = sorted(set([-HL + e for e in END] + [HL - e for e in END] +
                  [-1.97, -1.01, -0.96, -0.88, -0.80, -0.17, 0.15, 0.21, 0.27, 0.86, 0.98, 1.03, 1.24, 1.38, 1.42,
                   1.97, -2.22, 2.24]))
STATIONS = []
for a, b in zip(KEYS[:-1], KEYS[1:]):
    n = max(1, math.ceil((b - a) / 0.066 - 1e-6))
    for k in range(n):
        STATIONS.append(a + (b - a) * k / n)
STATIONS.append(KEYS[-1])

# ------------------------------------------------------------------------------------------------ parts
(P_CHASSIS, P_BONNET, P_BOOT, P_DFD, P_DFP, P_DRD, P_DRP,
 P_WS, P_RW, P_QD, P_QP, P_WFD, P_WFP, P_WRD, P_WRP) = range(15)
PANELS = {P_BONNET: 'bonnet', P_BOOT: 'boot', P_DFD: 'door_dside_f', P_DFP: 'door_pside_f',
          P_DRD: 'door_dside_r', P_DRP: 'door_pside_r'}
GLASS_PARTS = {P_WS, P_RW, P_QD, P_QP, P_WFD, P_WFP, P_WRD, P_WRP}
YD0, YD1, YD2 = -0.88, 0.21, 0.98          # front door front / B-pillar split / rear door rear


def classify(y, s, side):
    d = side > 0
    if -0.96 < y < -0.17 and s > 7.1:
        return P_WS
    if 0.86 < y < 1.38 and s > 7.1:
        return P_RW
    if 6.1 < s < 6.9:
        if -0.80 < y < 0.15:
            return P_WFD if d else P_WFP
        if 0.27 < y < 0.98:
            return P_WRD if d else P_WRP
        if 1.03 < y < 1.24:
            return P_QD if d else P_QP
    if YD0 < y < YD1 and 1.4 < s < 7.1:
        return P_DFD if d else P_DFP
    if YD1 < y < YD2 and 1.4 < s < 7.1:
        return P_DRD if d else P_DRP
    if -2.22 < y < -1.01 and s > 5.5:
        return P_BONNET
    if 1.42 < y < 2.24 and s > 5.5:
        return P_BOOT
    return P_CHASSIS


M_PAINT, M_BLACK, M_CHROME = range(3)


def surface_material(y, s):
    if s < 1.7:
        return M_BLACK                                   # underside, sills, lower valances
    if 5.88 < s < 5.96 and -0.80 < y < 1.24:
        return M_CHROME                                  # window-line strip
    if 5.96 < s < 7.1 and -1.01 < y < 1.24:
        return M_BLACK                                   # window frames, pillars (B), drip rail
    if -1.01 < y < -0.96 and s > 5.96:
        return M_BLACK                                   # cowl
    return M_PAINT


def build_body():
    order = [(s, 1) for s in S_VALUES] + [(s, -1) for s in reversed(S_VALUES[1:-1])]
    full = len(order)
    verts = [S(y, s, side) for y in STATIONS for s, side in order]
    faces, parts, fm = [], [], []
    for a in range(len(STATIONS) - 1):
        for k in range(full):
            k2 = (k + 1) % full
            q = (a * full + k, a * full + k2, (a + 1) * full + k2, (a + 1) * full + k)
            faces.append(q)
            y = (STATIONS[a] + STATIONS[a + 1]) / 2
            s = (order[k][0] + order[k2][0]) / 2
            side = 1 if sum(verts[i].x for i in q) >= 0 else -1
            parts.append(classify(y, s, side))
            fm.append(surface_material(y, s))
    for a in (0, len(STATIONS) - 1):                     # nose and tail caps
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            faces.append((c, a * full + (k + 1) % full, a * full + k))
            parts.append(P_CHASSIS)
            fm.append(M_PAINT)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (paint(), black(), chrome()):
        me.materials.append(m)
    attr = me.attributes.new('part', 'INT', 'FACE')
    for i, p in enumerate(parts):
        attr.data[i].value = p
    for p, i in zip(me.polygons, fm):
        p.material_index = i
        p.use_smooth = True
    ob = link(bpy.data.objects.new('body_src', me))
    recalc(ob)
    return ob


def cut_arches(body):
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=ARCH, radius2=ARCH, depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.645 + 0.45), yc, WR + 0.018))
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
    # the well faces from the cutters: dark
    bi = list(me.materials).index(black()) if black() in list(me.materials) else None
    if bi is None:
        me.materials.append(black()); bi = len(me.materials) - 1
    for p in me.polygons:
        if me.materials[p.material_index].name.startswith('trim_black'):
            p.material_index = bi


body = build_body()
cut_arches(body)
for p in body.data.polygons:
    p.use_smooth = True

# per vertex: the parts of the faces round it
_attr = body.data.attributes['part'].data
VP = [set() for _ in body.data.vertices]
for p in body.data.polygons:
    for v in p.vertices:
        VP[v].add(_attr[p.index].value)


def extract(name, keep, origin=None, offset=0.0, shrink=0.0, mats=None):
    bm = bmesh.new(); bm.from_mesh(body.data)
    oidx = {v: v.index for v in bm.verts}
    layer = bm.faces.layers.int.get('part')
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if not keep(f[layer])], context='FACES')
    bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
    if shrink:
        moves = {}
        for v in bm.verts:
            if not v.is_boundary:
                continue
            if not any((not keep(p)) and p not in GLASS_PARTS for p in VP[oidx[v]]):
                continue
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
    if mats:
        for m in mats:
            me.materials.append(m)
        for p in me.polygons:
            p.material_index = 0
    else:
        for m in body.data.materials:
            me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob)


# BVH of the whole body, for projecting lamps etc.
_bm = bmesh.new(); _bm.from_mesh(body.data)
BVH = BVHTree.FromBMesh(_bm)
_bm.free()

# ---- chassis: everything but glass; under the panels only a dark rim (seen through the shut lines) is kept
bm = bmesh.new(); bm.from_mesh(body.data)
L = bm.faces.layers.int.get('part')
bi = list(body.data.materials).index(black())
dead = []
for f in bm.faces:
    p = f[L]
    if p in GLASS_PARTS:
        dead.append(f)
    elif p in PANELS:
        if any(len(VP[v.index] - GLASS_PARTS) > 1 for v in f.verts):
            f.material_index = bi
        else:
            dead.append(f)
bmesh.ops.delete(bm, geom=dead, context='FACES')
bmesh.ops.delete(bm, geom=[v for v in bm.verts if not v.link_faces], context='VERTS')
cme = bpy.data.meshes.new('body')
bm.to_mesh(cme); bm.free()
for m in body.data.materials:
    cme.materials.append(m)
chassis = link(bpy.data.objects.new('body', cme))

hinge = {P_DFD: S(YD0, 4.0, 1), P_DFP: S(YD0, 4.0, -1), P_DRD: S(YD1, 4.0, 1), P_DRP: S(YD1, 4.0, -1),
         P_BONNET: Vector((0, -1.01, fC(-1.01))), P_BOOT: Vector((0, 1.42, fC(1.42)))}
panels = {}
for p, name in PANELS.items():
    panels[p] = extract(name, lambda q, p=p: q == p, origin=hinge[p], offset=0.002, shrink=0.006)
glass_body = extract('glass_body', lambda q: q in (P_WS, P_RW, P_QD, P_QP), offset=0.0015, mats=[glass()])
win = {}
for p, name in ((P_WFD, 'win_fd'), (P_WFP, 'win_fp'), (P_WRD, 'win_rd'), (P_WRP, 'win_rp')):
    win[p] = extract(name, lambda q, p=p: q == p, offset=0.0015, mats=[glass()])

# ------------------------------------------------------------------------------------------------ projected sheets

def project(x, z, d):
    """hit on the body for a ray along Y from the front (d=-1) or the back (d=+1)"""
    o = Vector((x, d * 4.0, z))
    r = Vector((0, -d, 0))
    loc, nor, idx, dist = BVH.ray_cast(o, r)
    if loc is None:
        return None, None
    if nor.dot(-r) < 0:
        nor = -nor
    return loc, nor


def sheet(name, d, shape, nu, nv, offset, matfn, mats, skirt=1, sink=0.004, sides=(1, -1)):
    """a sheet projected onto the body: shape(t, v) -> (x, z) for t, v in [0, 1]; side -1 mirrors it in X"""
    V, F, FM = [], [], []
    for side in sides:
        base = len(V)
        pts, nrm = [], []
        for j in range(nv + 1):
            for i in range(nu + 1):
                x, z = shape(i / nu, j / nv)
                loc, nor = project(x * side, z, d)
                if loc is None:
                    raise RuntimeError(f'{name}: ray missed at {x:.3f},{z:.3f}')
                pts.append(loc); nrm.append(nor)
        V.extend(p + n * offset for p, n in zip(pts, nrm))
        W = nu + 1
        for j in range(nv):
            for i in range(nu):
                f = (base + j * W + i, base + j * W + i + 1, base + (j + 1) * W + i + 1, base + (j + 1) * W + i)
                a, b, c = V[f[0]], V[f[1]], V[f[2]]
                n = (b - a).cross(c - a)
                if n.length < 1e-12:
                    a, b, c = V[f[0]], V[f[2]], V[f[3]]
                    n = (b - a).cross(c - a)
                if n.dot(nrm[j * W + i]) < 0:
                    f = f[::-1]
                F.append(f); FM.append(matfn(i, j))
        if skirt is not None:
            ring = ([j * 0 + i for i in range(nu)] + [i * 0 + nu + j * W for j in range(nv)] +
                    [nv * W + nu - i for i in range(nu)] + [nv * W - j * W for j in range(nv)])
            sb = len(V)
            for k in ring:
                V.append(pts[k] - nrm[k] * sink)
            for t in range(len(ring)):
                t2 = (t + 1) % len(ring)
                f = (base + ring[t], base + ring[t2], sb + t2, sb + t)
                a, b, c = V[f[0]], V[f[1]], V[f[2]]
                n = (b - a).cross(c - a)
                mid = sum((V[i] for i in f), Vector()) / 4
                cen = sum((V[base + i] for i in range(len(pts))), Vector()) / len(pts)
                if n.dot(mid - cen) < 0:
                    f = f[::-1]
                F.append(f); FM.append(skirt)
    return mesh_object(name, V, F, mats, FM, sharp=35)


LAMPMATS = [black(), chrome(), lamp(), amber(), red(), plate()]
I_BLK, I_CHR, I_WHT, I_AMB, I_RED, I_PLT = range(6)

# headlights: slim strips over the front corners, wrapping round
sheet('headlights', -1, lambda t, v: (0.40 + 0.45 * t, 0.605 + 0.02 * t + v * (0.05 + 0.01 * t)), 12, 4, 0.006,
      lambda i, j: I_BLK if j in (0, 3) else I_AMB if i >= 10 else I_WHT if j == 2 else I_CHR, LAMPMATS)
# grille: upright, black mesh in a chrome surround, horizontal bars
sheet('grille', -1, lambda t, v: ((t - 0.5) * 2 * (0.36 + 0.03 * v), 0.47 + 0.125 * v), 1, 7, 0.007,
      lambda i, j: I_CHR if j in (0, 6) else I_BLK if j % 2 else I_CHR, LAMPMATS, sides=(1,))
sheet('grille_side', -1, lambda t, v: (0.36 + 0.03 * v + 0.012 * t, 0.47 + 0.125 * v), 1, 6, 0.007,
      lambda i, j: I_CHR, LAMPMATS, skirt=None)
sheet('intake', -1, lambda t, v: (0.29 + 0.30 * t, 0.345 + (0.06 - 0.015 * t) * v), 4, 1, 0.004,
      lambda i, j: I_BLK, LAMPMATS, skirt=I_BLK)
sheet('plate_f', -1, lambda t, v: ((t - 0.5) * 0.52, 0.35 + 0.11 * v), 2, 1, 0.012,
      lambda i, j: I_PLT, LAMPMATS, sides=(1,), skirt=I_BLK)
# fog / DRL slits in the lower corners
sheet('fog', -1, lambda t, v: (0.62 + 0.13 * t, 0.42 + 0.025 * v + 0.012 * t), 4, 1, 0.005,
      lambda i, j: I_WHT, LAMPMATS, skirt=I_BLK)
# tail lights: slim wraparound clusters joined by a red light bar across the boot
sheet('taillights', 1, lambda t, v: (0.40 + 0.44 * t, 0.84 + 0.012 * t + v * (0.085 - 0.02 * t)), 12, 4, 0.006,
      lambda i, j: I_BLK if j in (0, 4) else I_WHT if (i <= 1 and j == 1) else I_AMB if (i >= 10 and j == 1)
      else I_RED, LAMPMATS)
sheet('lightbar', 1, lambda t, v: ((t - 0.5) * 0.80, 0.895 + 0.022 * v), 8, 1, 0.004,
      lambda i, j: I_RED, LAMPMATS, sides=(1,), skirt=I_BLK)
sheet('plate_r', 1, lambda t, v: ((t - 0.5) * 0.36, 0.56 + 0.17 * v), 2, 1, 0.012,
      lambda i, j: I_PLT, LAMPMATS, sides=(1,), skirt=I_BLK)
sheet('diffuser', 1, lambda t, v: ((t - 0.5) * 1.1, 0.385 + 0.06 * v), 8, 1, 0.004,
      lambda i, j: I_BLK, LAMPMATS, sides=(1,), skirt=I_BLK)
sheet('reflectors', 1, lambda t, v: (0.64 + 0.14 * t, 0.48 + 0.025 * v), 3, 1, 0.004,
      lambda i, j: I_RED, LAMPMATS, skirt=I_BLK)

# ------------------------------------------------------------------------------------------------ doors: glass, mirror, handles

for side, door, glass_o in ((1, panels[P_DFD], win[P_WFD]), (-1, panels[P_DFP], win[P_WFP])):
    k = S(-0.74, 5.96, side)
    pieces = [(ellipsoid(k + Vector((side * 0.13, 0.03, 0.07)), (0.10, 0.055, 0.058)), 0),
              (box(k + Vector((side * 0.04, 0.035, 0.03)), (0.045, 0.03, 0.02)), 1),
              (ellipsoid(k + Vector((side * 0.13, 0.066, 0.07)), (0.088, 0.022, 0.048), 12, 6), 2),
              (box(k + Vector((side * 0.215, 0.0, 0.055)), (0.006, 0.03, 0.008)), 3)]
    mirror = assemble('mirror', pieces, [paint(), black(), chrome(), amber()], sharp=60)
    recalc(mirror)
    h = S(0.02, 5.35, side) + normal(0.02, 5.35, side) * 0.01
    handle = assemble('handle', [(box(h, (0.012, 0.07, 0.013)), 0)], [chrome()], sharp=60)
    join(door, [glass_o, mirror, handle])
for side, door, glass_o in ((1, panels[P_DRD], win[P_WRD]), (-1, panels[P_DRP], win[P_WRP])):
    h = S(0.80, 5.35, side) + normal(0.80, 5.35, side) * 0.01
    handle = assemble('handle', [(box(h, (0.012, 0.07, 0.013)), 0)], [chrome()], sharp=60)
    join(door, [glass_o, handle])

# ------------------------------------------------------------------------------------------------ cabin

# liner: the inside of the glasshouse above the beltline (window openings left clear), plus a tub below
LY = [-1.01, -0.96, -0.88, -0.80, -0.50, -0.17, 0.15, 0.21, 0.27, 0.6, 0.86, 0.98, 1.03, 1.24, 1.38, 1.42]
LS = [5.0, 5.96, 7.1, 7.5, 8.0]
lorder = [(s, 1) for s in LS] + [(s, -1) for s in reversed(LS[:-1])]
n = len(lorder)
lv = [S(y, s, sd) - normal(y, s, sd) * 0.03 for y in LY for s, sd in lorder]
lf = []
for a in range(len(LY) - 1):
    for k in range(n - 1):
        ym = (LY[a] + LY[a + 1]) / 2
        sm = (lorder[k][0] + lorder[k + 1][0]) / 2
        if classify(ym, sm, lorder[k][1]) in GLASS_PARTS or (5.96 < sm < 7.1 and classify(ym, 6.5, 1) in GLASS_PARTS):
            continue
        lf.append((a * n + k, a * n + k + 1, (a + 1) * n + k + 1, (a + 1) * n + k))
pieces = [((lv, lf), 0)]
pieces += [(box((0, 0.245, 0.215), (0.72, 1.165, 0.015)), 0),                  # floor
           (box((0, -0.97, 0.58), (0.74, 0.02, 0.37)), 0),                     # firewall
           (box((0, 1.40, 0.62), (0.74, 0.02, 0.42)), 0),                      # behind the rear seat
           (box((0, 1.28, 1.035), (0.70, 0.13, 0.012)), 1)]                    # parcel shelf
for sd in (1, -1):
    pieces.append((box((sd * 0.75, 0.04, 0.57), (0.012, 0.92, 0.34)), 0))   # door cards
    pieces.append((box((sd * 0.62, 1.20, 0.57), (0.012, 0.20, 0.34)), 0))   # inside the rear arches
    pieces.append((box((sd * 0.75, 0.04, 0.82), (0.03, 0.9, 0.012)), 1))     # armrest
# seats
for xc in (0.37, -0.37):
    cushion = [rounded_rect(xc, 0.10, z, 0.24, 0.26) for z in (0.25, 0.46, 0.50)]
    pieces.append((loft_rings(cushion), 1))
    back = [rounded_rect(xc, 0.38 + 0.13 * t, 0.48 + 0.62 * t, 0.24 - 0.05 * t * t, 0.07) for t in (0.0, 0.5, 0.85, 1.0)]
    pieces.append((loft_rings(back), 1))
    pieces.append((box((xc, 0.53, 1.19), (0.13, 0.05, 0.08)), 1))           # headrest
bench = [rounded_rect(0, 0.92, z, 0.68, 0.24) for z in (0.25, 0.48, 0.52)]
pieces.append((loft_rings(bench), 1))
bback = [rounded_rect(0, 1.20 + 0.08 * t, 0.50 + 0.52 * t, 0.68, 0.07) for t in (0.0, 0.6, 1.0)]
pieces.append((loft_rings(bback), 1))
pieces.append((box((0, -0.20, 0.36), (0.10, 0.45, 0.14)), 1))               # console
# dashboard
dash = []
for t in range(9):
    x = -0.74 + 1.48 * t / 8
    dash.append([(x, -0.96, 0.64), (x, -0.56, 0.64), (x, -0.50, 0.80), (x, -0.58, 0.93), (x, -0.92, 0.97)])
pieces.append(((([Vector(p) for r in dash for p in r]), grid_faces(9, 5, wrap=True)), 1))
pieces.append((box((0, -0.53, 0.86), (0.13, 0.02, 0.07)), 0))              # centre screen
interior = assemble('interior', pieces, [inter(), black()], sharp=50)

# steering wheel: rim in the XZ plane tilted back, origin on the hub (driver on +X)
c = Vector((0.37, -0.40, 0.90))
tilt = Matrix.Rotation(math.radians(-24), 3, 'X')
ring = []
for k in range(24):
    a = 2 * math.pi * k / 24
    rr = []
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.18 + 0.016 * math.cos(b)
        rr.append(c + tilt @ Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a))))
    ring.append(rr)
wv = [p for r in ring for p in r]
wf = grid_faces(24, 6, wrap=True) + [(23 * 6 + j, 23 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
sp = []
for a in (0, math.pi, -math.pi / 2):
    d = Vector((math.cos(a), 0, math.sin(a)))
    p0, p1 = c + tilt @ (d * 0.04), c + tilt @ (d * 0.17)
    m = (p0 + p1) / 2
    vs, fs = box((0, 0, 0), (0.065 if a != -math.pi / 2 else 0.012, 0.008, 0.012 if a != -math.pi / 2 else 0.065))
    sp.append(([m + tilt @ v for v in vs], fs))
hub = box((0, 0, 0), (0.055, 0.025, 0.045))
pieces = [((wv, wf), 0), (([c + tilt @ v for v in hub[0]], hub[1]), 0)] + [(s_, 0) for s_ in sp]
pieces.append((box((0.37, -0.50, 0.84), (0.02, 0.10, 0.02)), 0))           # column
assemble('steeringw', pieces, [black()], origin=c, sharp=60)

# ------------------------------------------------------------------------------------------------ wheels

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


def build_wheel(name, yc, side):
    centre = Vector((side * TRK, yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(Vector(v) + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    prof = [(-h + 0.018, 0.222), (-h - 0.002, 0.25), (-h, 0.295), (-h + 0.012, 0.328), (-h + 0.04, WR),
            (h - 0.04, WR), (h - 0.012, 0.328), (h, 0.295), (h + 0.002, 0.25), (h - 0.018, 0.222)]
    add(*revolve(prof, 36, side), 0)
    add(*revolve([(h - 0.018, 0.222), (h - 0.01, 0.215), (h - 0.02, 0.205), (-h + 0.02, 0.205),
                  (-h + 0.018, 0.222)], 36, side), 1)
    add(*revolve([(h - 0.02, 0.205), (h - 0.07, 0.20), (h - 0.07, 0.0)], 36, side), 2)          # dark dish
    add(*revolve([(h - 0.05, 0.065), (h - 0.025, 0.06), (h - 0.016, 0.04), (h - 0.014, 0.0)], 18, side), 1)
    for k in range(5):                                 # five twin spokes
        for tw in (-1, 1):
            a = 2 * math.pi * k / 5 + tw * 0.11
            rings = []
            for r, w, wd in ((0.055, h - 0.022, 0.018), (0.205, h - 0.032, 0.012)):
                ca, sa = math.cos(a + tw * 0.03 * (r / 0.2)), math.sin(a + tw * 0.03 * (r / 0.2))
                rad, tang = Vector((0, ca, sa)), Vector((0, -sa, ca))
                p = rad * r
                rings.append([Vector((side * (w + 0.012), 0, 0)) + p + tang * wd,
                              Vector((side * (w + 0.012), 0, 0)) + p - tang * wd,
                              Vector((side * (w - 0.012), 0, 0)) + p - tang * wd,
                              Vector((side * (w - 0.012), 0, 0)) + p + tang * wd])
            vs = [v for r_ in rings for v in r_]
            fs = grid_faces(2, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (4, 5, 6, 7)]
            if side < 0:
                fs = [f[::-1] for f in fs]
            add(vs, fs, 1)
    # brake disc
    add(*revolve([(-0.02, 0.07), (-0.02, 0.17), (0.0, 0.17), (0.0, 0.07)], 24, side), 3)
    return mesh_object(name, V, F, [tyre(), rim(), black(), chrome()], FM, origin=centre, sharp=50)


for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, side)

# ------------------------------------------------------------------------------------------------ tidy, stats, export
bpy.data.objects.remove(body)
for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    for p in ob.data.polygons:
        p.use_smooth = True
    if ob.name in ('body', 'bonnet', 'boot') or ob.name.startswith('door_'):
        ob.data.set_sharp_from_angle(angle=math.radians(52))

tris = 0
for ob in scene.objects:
    if ob.type == 'MESH':
        tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3)
for ob in scene.objects:
    if ob.type == 'MESH':
        for v in ob.data.vertices:
            w = ob.matrix_world @ v.co
            mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
print(f'SEDAN STATS tris={tris} bbox={mx.x - mn.x:.3f}x{mx.y - mn.y:.3f}x{mx.z - mn.z:.3f} min={tuple(round(c, 3) for c in mn)} '
      f'objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('SEDAN OK ->', OUT)
