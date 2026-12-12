# An original police patrol car for the SEOUL traffic: a generic four-door saloon in a black-and-white livery
# (white doors and roof, black bonnet, boot, wings and lower body), roof light bar (red on the left / +X half,
# blue on the right / -X half), a push bar on the front bumper and a blank panel on each door. No badges, no text.
#   * metres, 1:1 — 4.60 m long (4.67 m over the push bar), 1.78 m wide, 1.45 m to the roof (1.57 m over the bar)
#   * wheelbase 2.80 m (axles at Y = -/+1.40), half track 0.80, wheels 0.68 m x 0.21 m
#   * front toward -Y, up +Z, the driver's side is +X; rotation and scale applied everywhere
#   * named parts: body (chassis), bonnet, boot, bumper_f / bumper_r, door_dside_f / door_pside_f (front doors,
#     origin on the front hinge, incl. their window glass, mirror, door panel and rubbing strip), door_dside_r /
#     door_pside_r, glass, lamps, grille, plates, push_bar, light_bar, interior, steeringw (origin on its hub),
#     wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on each axle)
#   * materials: livery_white, livery_black (no `paint`: the livery keeps its colours), glass, lamp_white,
#     lamp_red, lamp_amber, chrome, rim, tyre, trim_black, interior, plate, siren_red, siren_blue
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/police.py -- \
#       src/public/models/cars/police.glb tools/blender/police.blend
#
# Same approach as car.py: the body is one closed lofted surface S(y, s) from nine-point half cross-sections
# (floor, rocker, widest point, shoulder, belt, window sill, roof edge, centre) driven along the car by key curves;
# the arches are cut with a boolean, panels are split off along station / section lines (shrunk a little so the
# shut lines show). Lamps, grille, plates, door panels and rubbing strips are sheets projected onto the body.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/police.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

HL = 2.30                    # half length
YF, YR = -1.40, 1.40         # axles (front is -Y)
WR = 0.34                    # wheel radius
WW = 0.21                    # tyre width
TRK = 0.80                   # half track
ARCH = 0.395                 # wheel-arch radius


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


def white():   return mat('livery_white', 0xf0f1ef, 0.28, cull=True)
def blackp():  return mat('livery_black', 0x111214, 0.3, cull=True)
def black():   return mat('trim_black', 0x0b0b0c, 0.55)
def glass():   return mat('glass', 0x16202a, 0.05, alpha=0.42)
def chrome():  return mat('chrome', 0xd6d9de, 0.12, 1.0)
def lamp():    return mat('lamp_white', 0xf2f5ff, 0.15)
def tail():    return mat('lamp_red', 0xc8140c, 0.2)
def amber():   return mat('lamp_amber', 0xff8a00, 0.2)
def tyre():    return mat('tyre', 0x161616, 0.9)
def rim():     return mat('rim', 0xa4a8ad, 0.3, 1.0)
def inter():   return mat('interior', 0x2a2a2c, 0.8)
def plate():   return mat('plate', 0xf4f4f2, 0.4)
def red():     return mat('siren_red', 0xe0100c, 0.2)
def blue():    return mat('siren_blue', 0x0a3cff, 0.2)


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


def mesh_object(name, verts, faces, mats, face_mats=None, origin=None, sharp=40, smooth_shade=True):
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


def tube(a, b, r, segs=12):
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


def rounded_rect(cx, cy, cz, hw, hh, axis, n=4, r=0.3):
    """rounded rectangle ring normal to axis: 'z' -> (x, y) plane, 'y' -> (x, z), 'x' -> (y, z)"""
    pts = []
    rr = min(hw, hh) * r
    corners = [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)]
    for ux, uz, a0 in corners:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            u, w = ux + rr * math.cos(a), uz + rr * math.sin(a)
            pts.append((cx + u, cy, cz + w) if axis == 'y' else (cx, cy + u, cz + w) if axis == 'x' else (cx + u, cy + w, cz))
    return pts


def fix_normals(ob, inward=False):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if inward:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


# ------------------------------------------------------------------------------------------------ the body surface
# keys along the car, nose (-2.30) to tail (+2.30)
fW = curve([(-2.30, 0.66), (-2.28, 0.78), (-2.2, 0.85), (-1.9, 0.878), (-1.4, 0.89), (1.4, 0.89), (1.9, 0.882),
            (2.2, 0.855), (2.28, 0.79), (2.30, 0.66)])                       # half width at the widest point
fF = curve([(-2.30, 0.30), (-2.27, 0.22), (-2.15, 0.19), (-1.9, 0.18), (1.9, 0.19), (2.15, 0.23),
            (2.27, 0.29), (2.30, 0.36)])                                     # floor
fS = curve([(-2.30, 0.46), (-2.2, 0.52), (-1.4, 0.56), (1.4, 0.58), (2.2, 0.60), (2.30, 0.58)])   # widest point
fD = curve([(-2.30, 0.60), (-2.27, 0.70), (-2.15, 0.755), (-1.8, 0.80), (-1.2, 0.86), (-0.9, 0.90), (0.0, 0.93),
            (1.2, 0.955), (1.8, 0.965), (2.2, 0.95), (2.27, 0.90), (2.30, 0.76)])   # belt / shoulder
fC = curve([(-2.30, 0.60), (-2.27, 0.74), (-2.2, 0.785), (-1.9, 0.825), (-1.4, 0.88), (-1.0, 0.925),
            (-0.88, 0.965), (-0.6, 1.17), (-0.35, 1.36), (-0.15, 1.43), (0.2, 1.45), (0.65, 1.435),
            (0.92, 1.39), (1.2, 1.25), (1.45, 1.09), (1.65, 1.025), (2.1, 1.0), (2.25, 0.965), (2.30, 0.80)])  # centre top
fCab = curve([(-1.02, 0.0), (-0.88, 1.0), (1.36, 1.0), (1.70, 0.0)])          # 1 where there is a glasshouse
fGR = curve([(-0.88, 0.75), (-0.35, 0.665), (0.2, 0.655), (0.9, 0.65), (1.42, 0.64)])   # roof edge half width


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.84, zF)
    C = (W * 0.985, zF + (zS - zF) * 0.45)
    D = (W, zS)
    E = (W * 0.99, zS + (zD - zS) * 0.75)
    F = (W * 0.94, zD)
    Kd = (W * 0.70, zC + (zD - zC) * 0.35)
    gB = min(0.79, W * 0.885)
    Kc = (gB, zD + 0.012)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.36, zC + (zD - zC) * 0.06)
    Lc = (min(fGR(y), K[0] - 0.05), K[1] + (zC - K[1]) * 0.88)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
SEG_N = [3, 3, 3, 3, 3, 4, 6, 6]          # samples per section segment (A-B, B-C, ... L-J)
S_VALUES = []
for i, n in enumerate(SEG_N):
    for k in range(n):
        S_VALUES.append(i + k / n)
S_VALUES.append(float(NSEG))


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


NST = 104
STATIONS = []
for j in range(NST + 1):
    t = j / NST
    f = 0.42 * t + 0.58 * (0.5 - 0.5 * math.cos(math.pi * t))
    STATIONS.append(-HL + 2 * HL * f)

# ------------------------------------------------------------------------------------------------ parts
(P_CHASSIS, P_BUMPF, P_BUMPR, P_BONNET, P_BOOT, P_DOOR_DF, P_DOOR_PF, P_DOOR_DR, P_DOOR_PR,
 P_WS, P_WSR, P_WIN_DF, P_WIN_PF, P_WIN_DR, P_WIN_PR) = range(15)
PANELS = {P_BUMPF: 'bumper_f', P_BUMPR: 'bumper_r', P_BONNET: 'bonnet', P_BOOT: 'boot',
          P_DOOR_DF: 'door_dside_f', P_DOOR_PF: 'door_pside_f', P_DOOR_DR: 'door_dside_r', P_DOOR_PR: 'door_pside_r'}
GLASS = {P_WS: 'windscreen', P_WSR: 'rear_window', P_WIN_DF: 'window_df', P_WIN_PF: 'window_pf',
         P_WIN_DR: 'window_dr', P_WIN_PR: 'window_pr'}
Y_DOOR0, Y_DOOR1, Y_DOOR2 = -0.92, 0.19, 0.97
S_DOOR0, S_DOOR1 = 1.62, 6.0
Y_BON0, Y_BON1 = -2.24, -0.98
Y_BOOT0, Y_BOOT1 = 1.66, 2.255
S_WIN0, S_WIN1 = 6.1, 6.9


def classify(y, s, x, z):
    side = 1 if x >= 0 else -1
    if y < -2.04 and z < 0.575:
        return P_BUMPF
    if y > 2.06 and z < 0.66:
        return P_BUMPR
    if Y_BON0 < y < Y_BON1 and s > 5.45:
        return P_BONNET
    if -0.86 < y < -0.30 and s > 7.18:
        return P_WS
    if 0.96 < y < 1.50 and s > 7.18:
        return P_WSR
    if Y_BOOT0 < y < Y_BOOT1 and s > 5.45:
        return P_BOOT
    if S_WIN0 < s < S_WIN1:
        if -0.80 < y < 0.13:
            return P_WIN_DF if side > 0 else P_WIN_PF
        if 0.25 < y < 1.16:
            return P_WIN_DR if side > 0 else P_WIN_PR
    if S_DOOR0 < s < S_DOOR1:
        if Y_DOOR0 < y < Y_DOOR1:
            return P_DOOR_DF if side > 0 else P_DOOR_PF
        if Y_DOOR1 < y < Y_DOOR2:
            return P_DOOR_DR if side > 0 else P_DOOR_PR
    return P_CHASSIS


M_BLACK, M_WHITE, M_TRIM = range(3)


def surface_material(y, s, part):
    if part in (P_DOOR_DF, P_DOOR_PF, P_DOOR_DR, P_DOOR_PR):
        return M_WHITE
    c = fCab(y)
    if -0.95 < y < 1.55 and c > 0.5:
        if s > 7.18:
            return M_WHITE                               # roof
        if 5.98 < s:
            return M_TRIM                                # window surrounds, pillars, drip rails
    return M_BLACK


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
            cz = sum(verts[i].z for i in q) / 4
            p = classify(y, s, cx, cz)
            parts.append(p)
            fm.append(surface_material(y, s, p))
    for a, flip in ((0, False), (len(STATIONS) - 1, True)):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            f = (c, a * full + (k + 1) % full, a * full + k)
            faces.append(f[::-1] if flip else f)
            parts.append(P_BUMPF if a == 0 else P_BUMPR)
            fm.append(M_BLACK)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (blackp(), white(), black()):
        me.materials.append(m)
    attr = me.attributes.new('part', 'INT', 'FACE')
    for i, p in enumerate(parts):
        attr.data[i].value = p
    for p, i in zip(me.polygons, fm):
        p.material_index = i
        p.use_smooth = True
    ob = link(bpy.data.objects.new('body_src', me))
    fix_normals(ob)
    return ob


def cut_arches(body):
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=ARCH, radius2=ARCH, depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.60 + 0.45), yc, WR + 0.015))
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


def extract(src, keep, name, origin=None, offset=0.0, shrink=0.0, mats=None):
    bm = bmesh.new(); bm.from_mesh(src.data)
    bm.faces.ensure_lookup_table()
    layer = bm.faces.layers.int.get('part')
    dead = [f for f in bm.faces if not keep(f, layer)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    if shrink:
        border = [v for v in bm.verts if v.is_boundary]
        moves = {}
        for v in border:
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
    if mats:
        for f in bm.faces:
            f.material_index = 0
    o = Vector(origin) if origin else Vector((0, 0, 0))
    for v in bm.verts:
        v.co -= o
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in (mats or src.data.materials):
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob)


# ------------------------------------------------------------------------------------------------ projected sheets

BVH = None


def proj(name, axis, sign, u0, u1, v0, v1, off, mats, nu=8, nv=4, face_mat=None, origin=None, inset=None):
    """a sheet lying on the body, made by casting a grid of rays at it. axis 'y': grid over (x, z), seen from
    sign*Y (sign -1 = the front); axis 'x': grid over (y, z) seen from sign*X. inset(u_t, v_t) -> bool drops
    grid corners (rounded ends)."""
    verts, idx = [], {}
    for a in range(nu + 1):
        for b in range(nv + 1):
            u = u0 + (u1 - u0) * a / nu
            v = v0 + (v1 - v0) * b / nv
            if axis == 'y':
                start, d = Vector((u, sign * 5.0, v)), Vector((0, -sign, 0))
            else:
                start, d = Vector((sign * 5.0, u, v)), Vector((-sign, 0, 0))
            hit, n, _, _ = BVH.ray_cast(start, d, 10.0)
            if hit is None:
                continue
            if n.dot(d) > 0:
                n = -n
            idx[(a, b)] = len(verts)
            verts.append(hit + n * off)
    faces = []
    for a in range(nu):
        for b in range(nv):
            q = [(a, b), (a + 1, b), (a + 1, b + 1), (a, b + 1)]
            if all(k in idx for k in q):
                faces.append(tuple(idx[k] for k in q))
    # face the viewer
    out = []
    view = Vector((0, sign, 0)) if axis == 'y' else Vector((sign, 0, 0))
    for f in faces:
        p0, p1, p3 = verts[f[0]], verts[f[1]], verts[f[3]]
        nn = (p1 - p0).cross(p3 - p0)
        out.append(f if nn.dot(view) > 0 else f[::-1])
    fm = [face_mat(i) for i in range(len(out))] if face_mat else None
    return mesh_object(name, verts, out, mats, fm, origin=origin, sharp=60)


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
        V.extend(v + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    prof = [(-h + 0.02, 0.228), (-h + 0.002, 0.25), (-h - 0.004, 0.29), (-h + 0.004, 0.325), (-h + 0.024, 0.34),
            (-0.03, 0.34), (-0.026, 0.333), (0.026, 0.333), (0.03, 0.34),
            (h - 0.024, 0.34), (h - 0.004, 0.325), (h + 0.004, 0.29), (h - 0.002, 0.25), (h - 0.02, 0.228)]
    add(*revolve(prof, 36, side), 0)
    # rim: lip, barrel, a dished steel-wheel face with a plastic-free hub
    add(*revolve([(h - 0.02, 0.228), (h - 0.012, 0.224), (h - 0.018, 0.214), (h - 0.04, 0.212), (-h + 0.03, 0.212),
                  (-h + 0.02, 0.228)], 36, side), 1)
    add(*revolve([(h - 0.04, 0.212), (h - 0.05, 0.19), (h - 0.06, 0.15), (h - 0.05, 0.11), (h - 0.04, 0.085),
                  (h - 0.032, 0.06), (h - 0.03, 0.035), (h - 0.028, 0.0)], 36, side), 1)
    # six dark vent slots in the dish
    for k in range(6):
        a = 2 * math.pi * k / 6 + 0.26
        c, s_ = math.cos(a), math.sin(a)
        rad, tang = Vector((0, c, s_)), Vector((0, -s_, c))
        x = side * (h - 0.052)
        pts = [Vector((x, 0, 0)) + rad * r + tang * t for r, t in ((0.12, -0.022), (0.175, -0.03), (0.175, 0.03), (0.12, 0.022))]
        f = [(0, 1, 2, 3)] if side > 0 else [(3, 2, 1, 0)]
        add(pts, f, 2)
    add(*revolve([(h - 0.03, 0.045), (h - 0.022, 0.04), (h - 0.02, 0.0)], 16, side), 3)   # centre cap
    return mesh_object(name, V, F, [tyre(), rim(), black(), chrome()], FM, origin=centre, sharp=50)


# ------------------------------------------------------------------------------------------------ build the body

src = build_body()
cut_arches(src)
BVH = BVHTree.FromObject(src, bpy.context.evaluated_depsgraph_get())

PART = lambda want: (lambda f, L: f[L] == want)
chassis = extract(src, lambda f, L: f[L] not in GLASS, 'body')
TRIM_I = 2
bm = bmesh.new(); bm.from_mesh(chassis.data)
L = bm.faces.layers.int.get('part')
for f in bm.faces:
    if f[L] in PANELS:
        f.material_index = TRIM_I           # the shut lines under the panels
bm.to_mesh(chassis.data); bm.free()

hinges = {
    P_DOOR_DF: S(Y_DOOR0 + 0.01, 4.5, 1), P_DOOR_PF: S(Y_DOOR0 + 0.01, 4.5, -1),
    P_DOOR_DR: S(Y_DOOR1 + 0.01, 4.5, 1), P_DOOR_PR: S(Y_DOOR1 + 0.01, 4.5, -1),
    P_BONNET: Vector((0, Y_BON1, fC(Y_BON1))), P_BOOT: Vector((0, Y_BOOT0, fC(Y_BOOT0))),
    P_BUMPF: Vector((0, -2.2, 0.4)), P_BUMPR: Vector((0, 2.2, 0.45)),
}
panels = {}
for p, name in PANELS.items():
    panels[p] = extract(src, PART(p), name, origin=hinges[p], offset=0.002, shrink=0.004)
wins = {}
for p, name in GLASS.items():
    wins[p] = extract(src, PART(p), name, offset=-0.004 if p in (P_WS, P_WSR) else 0.0, mats=[glass()])

# cabin liner: a dark shell just inside the glasshouse so the inside never shows the livery's back faces
order = [(s_, 1) for s_ in S_VALUES[::2]] + [(s_, -1) for s_ in reversed(S_VALUES[2:-1:2])]
if order[len(S_VALUES[::2]) - 1][0] != 8.0:
    order.insert(len(S_VALUES[::2]), (8.0, 1))
ys = [y for y in STATIONS[::2] if -1.0 < y < 1.66]
lv = [S(y, s_, sd) - normal(y, s_, sd) * 0.03 for y in ys for s_, sd in order]
n = len(order)
lf = [(a * n + k, a * n + (k + 1) % n, (a + 1) * n + (k + 1) % n, (a + 1) * n + k)
      for a in range(len(ys) - 1) for k in range(n)
      if min(order[k][0], order[(k + 1) % n][0]) >= 4.0
      and not (S_WIN0 - 0.15 < (order[k][0] + order[(k + 1) % n][0]) / 2 < S_WIN1 + 0.15)
      and not ((order[k][0] + order[(k + 1) % n][0]) / 2 > 7.0 and fCab((ys[a] + ys[a + 1]) / 2) > 0.5
               and not (-0.25 < (ys[a] + ys[a + 1]) / 2 < 0.9))]
liner = mesh_object('cabin_liner', lv, lf, [inter()], sharp=0)
fix_normals(liner, inward=True)

# ---- front: grille, headlights, indicators, plate, fog lamps
proj('grille', 'y', -1, -0.40, 0.40, 0.46, 0.62, 0.006, [black(), chrome()], nu=10, nv=4,
     face_mat=lambda i: 1 if i % 4 == 3 else 0)
for sd in (1, -1):
    a, b = sorted((sd * 0.46, sd * 0.80))
    proj(f'headlight_{sd}', 'y', -1, a, b, 0.60, 0.71, 0.005, [lamp(), chrome()], nu=8, nv=3,
         face_mat=lambda i: 1 if i % 3 == 1 else 0)
    a, b = sorted((sd * 0.70, sd * 0.82))
    proj(f'indicator_f_{sd}', 'y', -1, a, b, 0.52, 0.575, 0.005, [amber()], nu=4, nv=1)
    a, b = sorted((sd * 0.56, sd * 0.68))
    proj(f'foglamp_{sd}', 'y', -1, a, b, 0.32, 0.37, 0.005, [lamp()], nu=3, nv=1)
proj('plate_f', 'y', -1, -0.26, 0.26, 0.33, 0.44, 0.008, [plate()], nu=6, nv=1)
proj('intake_f', 'y', -1, -0.45, 0.45, 0.24, 0.30, 0.004, [black()], nu=8, nv=1)

# ---- rear: tail lamps (red with a white reversing lamp and amber indicator), plate, reflector strip
for sd in (1, -1):
    a, b = sorted((sd * 0.44, sd * 0.79))
    proj(f'taillight_{sd}', 'y', 1, a, b, 0.80, 0.93, 0.005, [tail(), lamp(), amber()], nu=8, nv=3,
         face_mat=lambda i, sd=sd: 1 if (i // 3 in ((0,) if sd > 0 else (7,))) else 2 if (i // 3 in ((7,) if sd > 0 else (0,))) else 0)
proj('plate_r', 'y', 1, -0.26, 0.26, 0.80, 0.91, 0.008, [plate()], nu=6, nv=1)
proj('reflector_r', 'y', 1, -0.7, 0.7, 0.42, 0.46, 0.004, [tail()], nu=10, nv=1)

# ---- doors: rubbing strips, blank panels, handles
DOOR_EXTRA = {P_DOOR_DF: [], P_DOOR_PF: [], P_DOOR_DR: [], P_DOOR_PR: []}
for sd in (1, -1):
    for p, (y0, y1) in ((P_DOOR_DF if sd > 0 else P_DOOR_PF, (Y_DOOR0 + 0.03, Y_DOOR1 - 0.02)),
                        (P_DOOR_DR if sd > 0 else P_DOOR_PR, (Y_DOOR1 + 0.02, Y_DOOR2 - 0.04))):
        o = hinges[p]
        DOOR_EXTRA[p].append(proj(f'strip_{p}', 'x', sd, y0, y1, 0.50, 0.545, 0.006, [black()], nu=8, nv=1, origin=o))
        hy = y1 - 0.16
        DOOR_EXTRA[p].append(proj(f'handle_{p}', 'x', sd, hy - 0.07, hy + 0.07, 0.83, 0.86, 0.012, [black()], nu=2, nv=1, origin=o))
    # the blank panel: a black-edged white plate on each front door
    p = P_DOOR_DF if sd > 0 else P_DOOR_PF
    o = hinges[p]
    DOOR_EXTRA[p].append(proj(f'panel_edge_{p}', 'x', sd, -0.66, -0.06, 0.60, 0.78, 0.004, [blackp()], nu=6, nv=2, origin=o))
    DOOR_EXTRA[p].append(proj(f'panel_{p}', 'x', sd, -0.645, -0.075, 0.615, 0.765, 0.007, [white()], nu=6, nv=2, origin=o))
    # mirror on the front door, just behind the A-pillar
    k = S(-0.78, 6.0, sd)
    pieces = [(ellipsoid(k + Vector((sd * 0.13, 0.02, 0.07)), (0.085, 0.045, 0.055)), 0),
              (box(k + Vector((sd * 0.05, 0.02, 0.04)), (0.045, 0.02, 0.03)), 1),
              (box(k + Vector((sd * 0.13, 0.066, 0.07)), (0.07, 0.003, 0.042)), 2)]
    DOOR_EXTRA[p].append(assemble(f'mirror_{p}', pieces, [blackp(), black(), chrome()], origin=o, sharp=60))

# join each door with its window glass and extras; front doors keep the name and hinge origin
WIN_OF = {P_DOOR_DF: P_WIN_DF, P_DOOR_PF: P_WIN_PF, P_DOOR_DR: P_WIN_DR, P_DOOR_PR: P_WIN_PR}


def join(target, others):
    for ob in scene.objects:
        ob.select_set(False)
    for ob in others:
        ob.select_set(True)
    target.select_set(True)
    bpy.context.view_layer.objects.active = target
    bpy.ops.object.join()
    return target


for p, extras in DOOR_EXTRA.items():
    join(panels[p], extras + [wins[WIN_OF[p]]])

# ---- push bar on the front bumper
pieces = []
for xc in (-0.30, 0.30):
    pieces.append((tube((xc, -2.345, 0.24), (xc, -2.345, 0.80), 0.024), 0))
    for z in (0.36, 0.66):
        pieces.append((box((xc, -2.31, z), (0.02, 0.035, 0.02)), 0))
for z in (0.40, 0.70):
    pieces.append((tube((-0.42, -2.345, z), (0.42, -2.345, z), 0.02), 0))
for xc in (-0.42, 0.42):
    pieces.append((tube((xc, -2.345, 0.40), (xc, -2.345, 0.70), 0.02), 0))
pieces.append((box((0, -2.36, 0.55), (0.18, 0.006, 0.12)), 1))        # rubber pad
assemble('push_bar', pieces, [black(), blackp()], sharp=50)

# ---- roof light bar: black base, red lens on the left (+X) half, blue on the right (-X)
yb, zr = 0.06, fC(0.06)
base = loft_rings([rounded_rect(0, yb, z, 0.60, 0.14, 'z', n=5, r=0.6) for z in (zr - 0.05, zr + 0.035)])
feet = [box((sd * 0.45, yb, zr - 0.02), (0.05, 0.10, 0.03)) for sd in (1, -1)]
pieces = [(base, 0)] + [(f, 0) for f in feet]
for sd, mi in ((1, 1), (-1, 2)):
    rings = [rounded_rect(sd * 0.295, yb, zr + 0.035, 0.285 - 0.0, 0.12, 'z', n=5, r=0.7),
             rounded_rect(sd * 0.295, yb, zr + 0.10, 0.28, 0.115, 'z', n=5, r=0.7),
             rounded_rect(sd * 0.295, yb, zr + 0.12, 0.26, 0.095, 'z', n=5, r=0.7)]
    pieces.append((loft_rings(rings), mi))
assemble('light_bar', pieces, [black(), red(), blue()], sharp=50)

# ---- interior: seats, rear bench, dash, centre console, steering wheel
pieces = [(box((0, -0.25, 0.34), (0.09, 0.45, 0.10)), 0),                     # tunnel / console
          (box((0, 0.15, 0.25), (0.64, 1.12, 0.02)), 0),                        # cabin floor
          (box((0, -0.99, 0.62), (0.62, 0.02, 0.30)), 0)]                       # bulkhead behind the dash
for xc in (0.38, -0.38):
    cushion = [rounded_rect(xc, 0.02, z, 0.24, 0.26, 'z', n=3, r=0.4) for z in (0.30, 0.44, 0.50)]
    pieces.append((loft_rings(cushion), 0))
    back = [rounded_rect(xc, 0.26 + 0.12 * t, 0.46 + 0.62 * t, 0.24 - 0.04 * t * t, 0.07, 'z', n=3, r=0.6)
            for t in (0.0, 0.5, 0.85, 1.0)]
    pieces.append((loft_rings(back), 0))
    pieces.append((box((xc, 0.43, 1.15), (0.13, 0.05, 0.08)), 0))                 # head rest
bench = [rounded_rect(0, 0.85, z, 0.66, 0.25, 'z', n=3, r=0.4) for z in (0.30, 0.46, 0.52)]
pieces.append((loft_rings(bench), 0))
pieces.append((box((0, 1.17, 0.78), (0.66, 0.08, 0.30)), 0))
dash = []
for t in range(7):
    x = -0.70 + 1.40 * t / 6
    dash.append([(x, -0.98, 0.62), (x, -0.62, 0.66), (x, -0.56, 0.80), (x, -0.68, 0.93), (x, -0.98, 0.95)])
pieces.append((([Vector(p) for r in dash for p in r], grid_faces(7, 5, wrap=True)), 0))
assemble('interior', pieces, [inter()], sharp=50)

c = Vector((0.38, -0.50, 0.90))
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
hub = tube(c + Vector((0, 0.03, -0.012)), c + Vector((0, -0.03, 0.012)), 0.06, 12)
spokes = [box(c + Vector((sd * 0.10, 0, 0)), (0.09, 0.01, 0.02)) for sd in (1, -1)]
col = tube(c + Vector((0, 0.0, 0.0)), c + Vector((0, -0.30, -0.13)), 0.03, 8)
assemble('steeringw', [((wv, wf), 0), (hub, 0)] + [(s_, 0) for s_ in spokes] + [(col, 0)], [black()], origin=c, sharp=70)

# ---- wheels
for nm, yc, sd in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, sd)

# ---- tidy
bpy.data.objects.remove(src)
for ob in scene.objects:
    if ob.type == 'MESH' and ob.name in ('body', 'bonnet', 'boot', 'bumper_f', 'bumper_r') + tuple(PANELS.values()):
        ob.data.set_sharp_from_angle(angle=math.radians(50))
for ob in scene.objects:
    if ob.type == 'MESH' and (ob.name.startswith('wheel_') or ob.name in ('interior', 'steeringw', 'push_bar', 'light_bar')):
        fix_normals(ob)

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH':
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
print(f'POLICE STATS tris={tris} objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('POLICE OK ->', OUT)
