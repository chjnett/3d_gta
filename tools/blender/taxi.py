# A Seoul-style taxi: a generic four-door saloon (original design, no badges) with a roof-top taxi sign box,
# built from code in the house style of car.py (one lofted body surface, wheel arches cut with booleans, panels
# cut along feature lines, materials by name). Traffic-car budget (~20k triangles).
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/taxi.py -- \
#       src/public/models/cars/taxi.glb tools/blender/taxi.blend
#
# Size: 4.60 m long, 1.78 m wide (body), 1.45 m tall without the sign (~1.65 m with it).
# Wheels: axles at Y = -1.40 (front) / +1.40 (rear), centres at X = +-0.80, radius 0.34, tyre width 0.20.
# Front faces -Y, up +Z, driver (door_dside_f, wheel_lf, steeringw) on +X.
# Style cues that set it apart from the plain sedan: a wide hexagonal grille with three chrome bars, slim
# boomerang headlights with an amber strip under them, a full-width rear light bar, and a black side rubbing strip.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/taxi.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

WZ = 1.40                    # half wheelbase (wheelZ)
YF, YR = -WZ, WZ             # front / rear axle (front is -Y)
TRACK = 0.80                 # wheel centre X
WR = 0.34                    # wheel radius
WW = 0.20                    # tyre width
ARCH = 0.385                 # wheel-arch radius
LEN2 = 2.30                  # half length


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


def paint():    return mat('paint', 0x8a8a8a, 0.3, 0.35)
def black():    return mat('trim_black', 0x0e0e0f, 0.55)
def glass():    return mat('glass', 0x1a2026, 0.05, alpha=0.45)
def chrome():   return mat('chrome', 0xd2d5da, 0.15, 1.0)
def lamp():     return mat('lamp_white', 0xf2f4f8, 0.15)
def tail():     return mat('lamp_red', 0xc4120c, 0.25)
def amber():    return mat('lamp_amber', 0xff8c10, 0.25)
def tyre():     return mat('tyre', 0x161616, 0.9)
def rim():      return mat('rim', 0xa9adb3, 0.3, 1.0)
def interior(): return mat('interior', 0x2c2a28, 0.85)
def plate():    return mat('plate', 0xf4f4ef, 0.5)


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


def link(ob):
    scene.collection.objects.link(ob)
    return ob


def mesh_object(name, verts, faces, mats, face_mats=None, smooth_shade=True, origin=None, sharp=None):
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
    w = ob.location.copy()
    ob.data.transform(Matrix.Translation(w - pt))
    ob.location = pt


def recalc(ob, inward=False):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if inward:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


# ------------------------------------------------------------------------------------------------ the body surface
# keys along the car, nose (-2.30) to tail (+2.30): a three-box saloon
fW = curve([(-2.30, 0.64), (-2.27, 0.80), (-2.15, 0.866), (-1.85, 0.888), (-1.4, 0.895), (0.0, 0.89),
            (1.4, 0.895), (1.9, 0.886), (2.15, 0.862), (2.27, 0.81), (2.30, 0.66)])     # half width, widest point
fF = curve([(-2.30, 0.34), (-2.27, 0.23), (-2.12, 0.19), (-1.85, 0.17), (1.8, 0.175), (2.1, 0.22),
            (2.27, 0.30), (2.30, 0.42)])                                            # floor
fS = curve([(-2.30, 0.46), (-2.2, 0.47), (-1.4, 0.50), (0.0, 0.50), (1.4, 0.52), (2.2, 0.56), (2.30, 0.56)])
fD = curve([(-2.30, 0.66), (-2.27, 0.75), (-2.12, 0.815), (-1.8, 0.845), (-1.2, 0.88), (-0.6, 0.915),
            (0.2, 0.945), (1.0, 0.975), (1.6, 0.995), (2.1, 1.0), (2.27, 0.975), (2.30, 0.80)])  # shoulder / belt
fC = curve([(-2.30, 0.70), (-2.27, 0.775), (-2.12, 0.84), (-1.8, 0.875), (-1.3, 0.915), (-0.95, 0.955),
            (-0.82, 1.0), (-0.55, 1.18), (-0.3, 1.36), (-0.1, 1.43), (0.15, 1.45), (0.5, 1.45), (0.75, 1.42),
            (1.0, 1.33), (1.25, 1.18), (1.48, 1.06), (1.62, 1.035), (2.0, 1.04), (2.18, 1.035), (2.27, 1.0),
            (2.30, 0.82)])                                                          # centre top
fCab = curve([(-0.98, 0.0), (-0.84, 1.0), (1.36, 1.0), (1.56, 0.0)])                # 1 where there is a glasshouse
fGR = curve([(-0.84, 0.76), (-0.3, 0.685), (0.3, 0.665), (0.9, 0.68), (1.4, 0.76)])  # roof-edge half width


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.82, zF)
    C = (W * 0.98, zF + (zS - zF) * 0.5)
    D = (W, zS)
    E = (W * 0.985, zS + (zD - zS) * 0.7)
    F = (W * 0.93, zD)
    Kd = (W * 0.70, zC + (zD - zC) * 0.35)
    Kc = (min(0.80, W * 0.885), zD + 0.015)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.36, zC + (zD - zC) * 0.06)
    Lc = (min(fGR(y), K[0] - 0.05), K[1] + (zC - K[1]) * 0.88)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
S_VALUES = [0, 0.35, 0.7, 1.0, 1.5, 2.0, 2.5, 3.0, 3.33, 3.67, 4.0, 4.5, 5.0, 5.3, 5.6, 5.85,
            6.0, 6.08, 6.25, 6.5, 6.75, 6.92, 7.0, 7.08, 7.3, 7.55, 7.8, 8.0]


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


NST = 92
STATIONS = []
for j in range(NST + 1):
    t = j / NST
    f = 0.45 * t + 0.55 * (0.5 - 0.5 * math.cos(math.pi * t))
    STATIONS.append(-LEN2 + 2 * LEN2 * f)

# ------------------------------------------------------------------------------------------------ parts
(P_CHASSIS, P_BONNET, P_BOOT, P_DOOR_DF, P_DOOR_PF, P_DOOR_DR, P_DOOR_PR,
 P_WS, P_WSR, P_WIN_DF, P_WIN_PF, P_WIN_DR, P_WIN_PR) = range(13)
PANELS = {P_BONNET: 'bonnet', P_BOOT: 'boot', P_DOOR_DF: 'door_dside_f', P_DOOR_PF: 'door_pside_f',
          P_DOOR_DR: 'door_dside_r', P_DOOR_PR: 'door_pside_r'}
GLASS = {P_WS: 'windscreen', P_WSR: 'windscreen_r', P_WIN_DF: 'window_lf', P_WIN_PF: 'window_rf',
         P_WIN_DR: 'window_lr', P_WIN_PR: 'window_rr'}
Y_DF0, Y_DF1 = -0.96, 0.22          # front door
Y_DR0, Y_DR1 = 0.25, 1.16           # rear door
Y_BON0, Y_BON1 = -2.16, -0.90
Y_BOOT0, Y_BOOT1 = 1.58, 2.22


def classify(y, s, x):
    side = 1 if x >= 0 else -1
    if Y_BON0 < y < Y_BON1 and s > 5.3:
        return P_BONNET
    if -0.86 < y < -0.18 and s > 7.08:
        return P_WS
    if 0.80 < y < 1.44 and s > 7.08:
        return P_WSR
    if Y_BOOT0 < y < Y_BOOT1 and s > 5.3:
        return P_BOOT
    if 6.08 < s < 6.92:
        if -0.80 < y < 0.17:
            return P_WIN_DF if side > 0 else P_WIN_PF
        if 0.30 < y < 1.30:
            return P_WIN_DR if side > 0 else P_WIN_PR
    if 1.55 < s < 5.98:
        if Y_DF0 < y < Y_DF1:
            return P_DOOR_DF if side > 0 else P_DOOR_PF
        if Y_DR0 < y < Y_DR1:
            return P_DOOR_DR if side > 0 else P_DOOR_PR
    return P_CHASSIS


M_PAINT, M_BLACK = range(2)


def surface_material(y, s, part):
    if s < 1.0:
        return M_BLACK                                   # underside
    if y < -2.12 and s < 1.9:
        return M_BLACK                                   # front lip
    if y > 2.12 and s < 1.75:
        return M_BLACK                                   # rear diffuser band
    if part not in GLASS and fCab(y) > 0.5 and -0.87 < y < 1.33 and 5.95 < s < 7.1:
        return M_BLACK                                   # window frames, B-pillar, belt strip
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
            faces.append(q)
            y = (STATIONS[a] + STATIONS[a + 1]) / 2
            s = (order[k][0] + order[k2][0]) / 2
            cx = sum(verts[i].x for i in q) / 4
            p = classify(y, s, cx)
            parts.append(p)
            fm.append(surface_material(y, s, p))
    for a in (0, len(STATIONS) - 1):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            faces.append((c, a * full + (k + 1) % full, a * full + k))
            parts.append(P_CHASSIS)
            fm.append(M_PAINT if a else M_PAINT)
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
    ob = link(bpy.data.objects.new('body', me))
    recalc(ob)
    return ob


def cut_arches(body):
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=44, radius1=ARCH, radius2=ARCH, depth=0.9)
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


def extract(src, keep, name, offset=0.0, shrink=0.0, mats=None):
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
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in (mats or src.data.materials):
        me.materials.append(m)
    if mats:
        for p in me.polygons:
            p.material_index = 0
    return link(bpy.data.objects.new(name, me))


# ------------------------------------------------------------------------------------------------ surface details

def patch(name, y0, y1, s0, s1, off, mats, ny=8, ns=2, side=1, face_mat=None):
    """a sheet lying on the body S(y, s), pushed out by off"""
    verts = []
    for a in range(ny + 1):
        y = y0 + (y1 - y0) * a / ny
        for b in range(ns + 1):
            s = s0 + (s1 - s0) * b / ns
            verts.append(S(y, s, side) + normal(y, s, side) * off)
    faces = grid_faces(ny + 1, ns + 1)
    p = verts[faces[0][0]]; n = (verts[faces[0][1]] - p).cross(verts[faces[0][3]] - p)
    if n.dot(normal(y0, s0, side)) < 0:
        faces = [f[::-1] for f in faces]
    fmats = [face_mat(i) for i in range(len(faces))] if face_mat else None
    return mesh_object(name, verts, faces, mats, fmats)


BVH = None


def decal(name, quads, rear, mats, nu=6, nv=3, off=0.006, face_mat=None):
    """flat shapes drawn in the front (or rear) view, (x, z) corners BL, BR, TR, TL, projected onto the body along
    the car's length and lifted off it by off. face_mat(q, i, j) -> material index"""
    d = Vector((0, -1, 0)) if rear else Vector((0, 1, 0))
    y0 = 6.0 if rear else -6.0
    V, F, FM = [], [], []
    for qi, q in enumerate(quads):
        base = len(V)
        for j in range(nv + 1):
            v = j / nv
            for i in range(nu + 1):
                u = i / nu
                x = (q[0][0] * (1 - u) + q[1][0] * u) * (1 - v) + (q[3][0] * (1 - u) + q[2][0] * u) * v
                z = (q[0][1] * (1 - u) + q[1][1] * u) * (1 - v) + (q[3][1] * (1 - u) + q[2][1] * u) * v
                hit, nrm, _, _ = BVH.ray_cast(Vector((x, y0, z)), d)
                if hit is None:
                    hit, nrm = Vector((x, -LEN2 if not rear else LEN2, z)), -d
                if nrm.dot(d) > 0:
                    nrm = -nrm
                V.append(hit + nrm * off)
        for j in range(nv):
            for i in range(nu):
                a = base + j * (nu + 1) + i
                f = (a, a + 1, a + nu + 2, a + nu + 1)
                fn = (V[f[1]] - V[f[0]]).cross(V[f[3]] - V[f[0]])
                if fn.dot(d) > 0:
                    f = f[::-1]
                F.append(f)
                FM.append(face_mat(qi, i, j) if face_mat else 0)
    return mesh_object(name, V, F, mats, FM)


def mirror_q(q):
    """a quad mirrored to -X, corners kept in BL, BR, TR, TL order"""
    return [(-q[1][0], q[1][1]), (-q[0][0], q[0][1]), (-q[3][0], q[3][1]), (-q[2][0], q[2][1])]


# ------------------------------------------------------------------------------------------------ primitives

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


def rounded_rect(cx, cy, cz, hw, hh, axis, n=3, r=0.3):
    pts = []
    rr = min(hw, hh) * r
    corners = [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)]
    for ux, uz, a0 in corners:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            u, w = ux + rr * math.cos(a), uz + rr * math.sin(a)
            pts.append((cx + u, cy, cz + w) if axis == 'y' else (cx, cy + u, cz + w) if axis == 'x' else (cx + u, cy + w, cz))
    return pts


# ------------------------------------------------------------------------------------------------ wheels

def build_wheel(name, yc, side):
    centre = Vector((side * TRACK, yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(Vector(v) + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    add(*revolve([(-h + 0.012, 0.243), (-h - 0.002, 0.27), (-h, 0.31), (-h + 0.014, 0.333), (-h + 0.034, WR),
                  (-0.02, WR), (-0.012, WR - 0.006), (0.012, WR - 0.006), (0.02, WR),
                  (h - 0.034, WR), (h - 0.014, 0.333), (h, 0.31), (h + 0.002, 0.27), (h - 0.012, 0.243)], 32, side), 0)
    add(*revolve([(h - 0.012, 0.243), (h - 0.006, 0.236), (h - 0.022, 0.226), (-h + 0.02, 0.226),
                  (-h + 0.012, 0.243)], 32, side), 1)
    add(*revolve([(h - 0.022, 0.226), (h - 0.05, 0.205), (h - 0.07, 0.07)], 32, side), 2)       # dark dish
    add(*revolve([(h - 0.07, 0.07), (h - 0.045, 0.068), (h - 0.034, 0.05), (h - 0.03, 0.0)], 16, side), 1)  # hub
    for k in range(5):                                                                    # five spokes
        a = 2 * math.pi * k / 5 + math.pi / 2
        ring = []
        for r, w, wd in ((0.06, h - 0.04, 0.03), (0.215, h - 0.03, 0.022)):
            c, s_ = math.cos(a), math.sin(a)
            tang = Vector((0, -s_, c)); rad = Vector((0, c, s_))
            p = rad * r
            ring.append([Vector((side * (w + 0.012), 0, 0)) + p + tang * wd,
                         Vector((side * (w + 0.012), 0, 0)) + p - tang * wd,
                         Vector((side * (w - 0.025), 0, 0)) + p - tang * wd,
                         Vector((side * (w - 0.025), 0, 0)) + p + tang * wd])
        verts = [v for r_ in ring for v in r_]
        faces = grid_faces(2, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (4, 5, 6, 7)]
        if side < 0:
            faces = [f[::-1] for f in faces]
        add(verts, faces, 1)
    ob = mesh_object(name, V, F, [tyre(), rim(), black()], FM, origin=centre, sharp=50)
    recalc(ob)
    return ob


# ------------------------------------------------------------------------------------------------ build

body = build_body()
cut_arches(body)
dg = bpy.context.evaluated_depsgraph_get()
BVH = BVHTree.FromObject(body, dg)

chassis = extract(body, lambda f, L: f[L] not in GLASS, 'chassis')
for p in chassis.data.polygons:
    pass
bm = bmesh.new(); bm.from_mesh(chassis.data)
L = bm.faces.layers.int.get('part')
for f in bm.faces:
    if f[L] in PANELS:
        f.material_index = M_BLACK                       # panel gaps show dark
bm.to_mesh(chassis.data); bm.free()

panels = {p: extract(body, (lambda want: lambda f, L: f[L] == want)(p), n, offset=0.0025, shrink=0.004)
          for p, n in PANELS.items()}
glass_obs = {p: extract(body, (lambda want: lambda f, L: f[L] == want)(p), n, offset=0.0015, mats=[glass()])
             for p, n in GLASS.items()}

# cabin liner: the inside of the glasshouse and doors, seen through the windows
order = [(s_, 1) for s_ in S_VALUES] + [(s_, -1) for s_ in reversed(S_VALUES[1:-1])]
n = len(order)
ys = [y for y in STATIONS if -0.95 < y < 1.5]
lv = [S(y, s_, sd) - normal(y, s_, sd) * 0.025 for y in ys for s_, sd in order]
lf = []
for a in range(len(ys) - 1):
    for k in range(n):
        k2 = (k + 1) % n
        sm = (order[k][0] + order[k2][0]) / 2
        if sm < 3.0:
            continue
        if classify((ys[a] + ys[a + 1]) / 2, sm, order[k][1]) not in GLASS:
            lf.append((a * n + k, a * n + k2, (a + 1) * n + k2, (a + 1) * n + k))
liner = mesh_object('cabin_liner', lv, lf, [interior()])
recalc(liner)
# the liner is an open sheet: point its faces at the cabin centre
bm = bmesh.new(); bm.from_mesh(liner.data); bm.normal_update()
flip = [f for f in bm.faces if f.normal.dot(f.calc_center_median() - Vector((0, f.calc_center_median().y, 0.8))) > 0]
bmesh.ops.reverse_faces(bm, faces=flip)
bm.to_mesh(liner.data); bm.free()

# ---- front: boomerang headlights, amber strip, hexagonal chrome-bar grille, lower intake, plate
HL = [(0.44, 0.665), (0.81, 0.705), (0.81, 0.755), (0.44, 0.745)]
HL_IN = [(0.33, 0.70), (0.44, 0.665), (0.44, 0.745), (0.36, 0.735)]
AMB = [(0.50, 0.635), (0.80, 0.668), (0.80, 0.692), (0.50, 0.655)]
quads = [HL, HL_IN, mirror_q(HL), mirror_q(HL_IN)]
decal('headlights', quads, False, [lamp(), chrome(), black()], nu=6, nv=3,
      face_mat=lambda q, i, j: 1 if j == 0 else (2 if (q in (0, 2) and i == (5 if q == 0 else 0)) else 0))
decal('indicators_f', [AMB, mirror_q(AMB)], False, [amber()], nu=5, nv=1)
GR_TOP = [(-0.45, 0.555), (0.45, 0.555), (0.36, 0.66), (-0.36, 0.66)]
GR_BOT = [(-0.38, 0.47), (0.38, 0.47), (0.45, 0.555), (-0.45, 0.555)]
decal('grille', [GR_BOT, GR_TOP], False, [black(), chrome()], nu=8, nv=4, off=0.008,
      face_mat=lambda q, i, j: 1 if (q == 0 and j == 2) or (q == 1 and j in (0, 2)) else 0)
decal('grille_frame', [[(-0.47, 0.548), (0.47, 0.548), (0.47, 0.562), (-0.47, 0.562)],
                       [(-0.37, 0.655), (0.37, 0.655), (0.37, 0.672), (-0.37, 0.672)]], False, [chrome()],
      nu=10, nv=1, off=0.010)
decal('intake_f', [[(-0.58, 0.22), (0.58, 0.22), (0.62, 0.31), (-0.62, 0.31)]], False, [black()], nu=10, nv=2)
decal('plate_f', [[(-0.24, 0.34), (0.24, 0.34), (0.24, 0.445), (-0.24, 0.445)]], False, [plate()], nu=4, nv=1,
      off=0.012)
for side in (1, -1):                                           # fog-lamp pods in the corners of the intake
    q = [(0.64, 0.25), (0.76, 0.25), (0.76, 0.31), (0.64, 0.31)]
    decal(f'foglamp_{side}', [q if side > 0 else mirror_q(q)], False, [black(), lamp()], nu=3, nv=1,
          face_mat=lambda q_, i, j: 1 if i == 1 else 0)

# ---- rear: full-width light bar, reversing lamps, plate
TL = [(0.52, 0.82), (0.83, 0.84), (0.83, 0.95), (0.52, 0.94)]
BAR = [(-0.52, 0.885), (0.52, 0.885), (0.52, 0.925), (-0.52, 0.925)]
decal('taillights', [TL, mirror_q(TL)], True, [tail(), lamp(), amber()], nu=6, nv=3,
      face_mat=lambda q, i, j: 1 if (j == 0 and i in ((0, 1) if q == 0 else (4, 5))) else
      2 if (j == 0 and i in ((4, 5) if q == 0 else (0, 1))) else 0)
decal('lightbar_r', [BAR], True, [tail()], nu=12, nv=1)
decal('plate_r', [[(-0.24, 0.62), (0.24, 0.62), (0.24, 0.725), (-0.24, 0.725)]], True, [plate()], nu=4, nv=1,
      off=0.010)
decal('bumper_strip_r', [[(-0.70, 0.45), (0.70, 0.45), (0.70, 0.49), (-0.70, 0.49)]], True, [black()], nu=10, nv=1)

# ---- sides: rubbing strips, side repeaters, door handles, sill
for side in (1, -1):
    patch(f'rubstrip_{side}', -0.92, 1.12, 3.25, 3.55, 0.006, [black()], ny=18, ns=1, side=side)
    patch(f'repeater_{side}', -1.86, -1.76, 4.35, 4.6, 0.004, [amber()], ny=2, ns=1, side=side)
    for y0 in (-0.02, 0.92):
        patch(f'handle_{side}_{y0}', y0, y0 + 0.13, 5.45, 5.62, 0.008, [chrome()], ny=2, ns=1, side=side)

# ---- mirrors (joined into the front doors below)
mirrors = {}
for side in (1, -1):
    k = Vector(S(-0.74, 6.0, side))
    pieces = [(ellipsoid(k + Vector((side * 0.13, 0.03, 0.07)), (0.09, 0.055, 0.055)), 0),
              (box(k + Vector((side * 0.05, 0.04, 0.035)), (0.045, 0.02, 0.025)), 1),
              (ellipsoid(k + Vector((side * 0.13, 0.062, 0.07)), (0.075, 0.025, 0.044), 12, 6), 2),
              (box(k + Vector((side * 0.205, -0.01, 0.055)), (0.008, 0.03, 0.008)), 3)]
    mirrors[side] = assemble(f'mirror_{side}', pieces, [paint(), black(), chrome(), amber()], sharp=60)
    recalc(mirrors[side])

# ---- front doors: panel + window glass + mirror, origin on the front hinge line
for p, gp, side in ((P_DOOR_DF, P_WIN_DF, 1), (P_DOOR_PF, P_WIN_PF, -1)):
    name = PANELS[p]
    door = join([panels[p], glass_obs[gp], mirrors[side]], name)
    set_origin(door, S(Y_DF0 + 0.01, 4.0, side))
for p, gp, side in ((P_DOOR_DR, P_WIN_DR, 1), (P_DOOR_PR, P_WIN_PR, -1)):
    join([panels[p], glass_obs[gp]], PANELS[p])

bpy.data.meshes.remove(body.data)

# ---- interior: floor, seats, dashboard, steering wheel
pieces = [(box((0, 0.25, 0.26), (0.74, 1.15, 0.02)), 0),
          (box((0, -0.70, 0.86), (0.74, 0.12, 0.08)), 0),                 # dashboard
          (box((0, -0.62, 0.66), (0.72, 0.06, 0.14)), 0),
          (box((0, -0.25, 0.38), (0.12, 0.45, 0.10)), 0),                 # centre console
          (box((0, 1.38, 1.02), (0.70, 0.12, 0.02)), 0)]                  # parcel shelf
for xc in (0.37, -0.37):
    pieces.append((loft_rings([rounded_rect(xc, 0.02, z, 0.24, 0.26, 'z', r=0.4) for z in (0.28, 0.48, 0.53)]), 0))
    pieces.append((loft_rings([rounded_rect(xc, 0.30 + 0.14 * t, 0.50 + 0.62 * t, 0.24 - 0.04 * t * t, 0.07, 'z', r=0.6)
                               for t in (0.0, 0.5, 0.9, 1.0)]), 0))
    pieces.append((box((xc, 0.48, 1.16), (0.12, 0.05, 0.07)), 0))         # head rests
pieces.append((loft_rings([rounded_rect(0, 0.95, z, 0.72, 0.26, 'z', r=0.3) for z in (0.28, 0.50, 0.55)]), 0))
pieces.append((loft_rings([rounded_rect(0, 1.24 + 0.10 * t, 0.52 + 0.52 * t, 0.70, 0.07, 'z', r=0.5)
                           for t in (0.0, 0.6, 1.0)]), 0))
interior_ob = assemble('interior', pieces, [interior()], sharp=50)
recalc(interior_ob)

c = Vector((0.37, -0.50, 0.92))
tilt = math.radians(25)
wheel = []
for k in range(24):
    a = 2 * math.pi * k / 24
    ring = []
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.18 + 0.016 * math.cos(b)
        p = Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a)))
        p = Vector((p.x, p.y * math.cos(tilt) - p.z * math.sin(tilt), p.y * math.sin(tilt) + p.z * math.cos(tilt)))
        ring.append(c + p)
    wheel.append(ring)
wv = [p for r in wheel for p in r]
wf = grid_faces(24, 6, wrap=True) + [(23 * 6 + j, 23 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
hub = box(c + Vector((0, 0.02, 0)), (0.05, 0.03, 0.05))
spoke = box(c + Vector((0, 0.01, -0.09)), (0.02, 0.012, 0.09))
col = box(c + Vector((0, -0.14, -0.06)), (0.035, 0.14, 0.035))
sw = assemble('steeringw', [((wv, wf), 0), (hub, 0), (spoke, 0), (col, 0)], [black()], origin=c, sharp=70)
recalc(sw)

# ---- the taxi sign: a sloped box across the roof, lit faces front and back, black frame
y0 = 0.30
zr = fC(y0)
sv, sf = [], []
prof = [(y0 - 0.12, zr + 0.025), (y0 + 0.12, zr + 0.025), (y0 + 0.05, zr + 0.20), (y0 - 0.05, zr + 0.20)]
for x in (-0.30, 0.30):
    for py, pz in prof:
        sv.append((x, py, pz))
sf = [(0, 1, 2, 3)[::-1], (4, 5, 6, 7), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
pieces = [((sv, sf), 0)]
pieces.append((box((0, y0, zr + 0.005), (0.25, 0.09, 0.03)), 0))         # base plinth on the roof
for front in (True, False):
    sgn = -1 if front else 1
    # lit panel inset 2.5 cm from the frame, 4 mm proud of the sloped face
    a = Vector((0, y0 + sgn * 0.12, zr + 0.025)); b = Vector((0, y0 + sgn * 0.05, zr + 0.20))
    nrm = Vector((0, sgn * (b.z - a.z), -(b.y - a.y) * sgn)).normalized()
    nrm = nrm if nrm.y * sgn > 0 else -nrm
    lv_ = []
    for t in (0.14, 0.86):
        pt = a.lerp(b, t) + nrm * 0.004
        for x in (-0.27, 0.27):
            lv_.append((x, pt.y, pt.z))
    pieces.append(((lv_, [(0, 1, 3, 2)]), 1))
sign = assemble('taxi_sign', pieces, [black(), lamp()], sharp=30)
recalc(sign)

# ---- wheels
for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, side)

# ---- tidy
for ob in scene.objects:
    if ob.type == 'MESH' and (ob.name in ('chassis', 'bonnet', 'boot') or ob.name.startswith('door_')):
        ob.data.set_sharp_from_angle(angle=math.radians(52))

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH' and not ob.hide_render:
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3)
for ob in scene.objects:
    if ob.type == 'MESH':
        for v in ob.data.vertices:
            w = ob.matrix_world @ v.co
            mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
d = mx - mn
print(f'TAXI STATS tris={tris} bbox={d.x:.3f}x{d.y:.3f}x{d.z:.3f} min={tuple(round(v, 3) for v in mn)} '
      f'objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('TAXI OK ->', OUT)
