# An original mid-engine Italian-style sports car (a red V8 berlinetta: low nose, cab-forward glasshouse, fastback
# over the engine, wide rear haunches, round twin tail lights), built in Blender from code to the layout GTA V
# vehicle mods expect:
#   * metres, 1:1 — 4.50 m long, 1.95 m wide, 1.22 m tall, 2.70 m wheelbase, 0.68 m x 0.28 m wheels
#   * front toward -Y, up +Z (pass --front +y to turn it round), rotation and scale applied on every object
#   * separate, named parts: chassis, door_dside_f / door_pside_f (driver = the car's left, +X), bonnet, boot,
#     bumper_f / bumper_r, wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on each axle), windscreen,
#     windscreen_r, window_lf / window_rf (children of the doors), headlight_l/r, taillight_l/r, exhaust,
#     mirror_l/r, plus an interior and a hidden low-poly collision proxy
#   * hinges as origins: doors at their front edge, the bonnet at its rear edge, the boot (engine lid) at its front
#
#   blender -b --factory-startup -P tools/blender/car.py -- out.glb out.blend [--front +y]
#
# The body is one closed surface S(y, s): at each station y along the car a half cross-section runs from the
# middle of the floor (s=0) round the side to the middle of the roof (s=8) through nine control points (floor
# edge, rocker, widest point, shoulder, fender crest, deck / window sill, roof edge, centre), each driven along
# the car by a smooth key curve. The wheel arches are cut with booleans, the panels are cut along station and
# section lines, so their edges follow the car's feature lines.
import bpy, bmesh, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
FLIP = '--front' in argv and argv[argv.index('--front') + 1].lower() in ('+y', 'y')
paths = [a for a in argv if not a.startswith('--') and a.lower() not in ('+y', '-y', 'y')]
OUT = paths[0] if paths else '/tmp/car.glb'
BLEND = paths[1] if len(paths) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

WB = 2.70                    # wheelbase
YF, YR = -WB / 2, WB / 2     # front / rear axle (front is -Y)
WR = 0.34                    # wheel radius (0.68 m)
WW = 0.28                    # wheel width
TF, TR = 0.825, 0.835         # half track, front / rear
ARCH = 0.392                 # wheel-arch radius


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, coat=0.0, emit=0.0, alpha=1.0, cull=False):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if coat:
        p.inputs['Coat Weight'].default_value = coat
        p.inputs['Coat Roughness'].default_value = 0.03
    if emit:
        p.inputs['Emission Color'].default_value = srgb(hexc)
        p.inputs['Emission Strength'].default_value = emit
    if alpha < 1:
        p.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            m.blend_method = 'BLEND'
    m.use_backface_culling = cull
    MATS[name] = m
    return m


def paint():       return mat('paint', 0xb8100d, 0.2, 0.45, coat=1.0, cull=True)
def gap():         return mat('panel_gap', 0x050505, 0.8, cull=True)
def black():       return mat('trim_black', 0x0c0c0d, 0.35)
def matte():       return mat('trim_matte', 0x121213, 0.75)
def well():        return mat('wheel_well', 0x060606, 0.95)
def glass():       return mat('glass', 0x0e1216, 0.04, alpha=0.38)
def lens():        return mat('lens', 0x1a1d21, 0.05, metal=0.6)
def chrome():      return mat('chrome', 0xd6d9de, 0.12, 1.0)
def lamp():        return mat('lamp_white', 0xf4f6ff, 0.2, emit=3.0)
def tail():        return mat('lamp_red', 0xe0140c, 0.25, emit=2.5)
def tyre():        return mat('tyre', 0x151515, 0.88)
def rim():         return mat('rim', 0x9fa3a9, 0.28, 1.0)
def rim_dark():    return mat('rim_dark', 0x2a2b2e, 0.35, 0.8)
def disc():        return mat('brake_disc', 0x6c6f74, 0.45, 0.85)
def caliper():     return mat('caliper', 0xf0b400, 0.35)
def leather():     return mat('leather', 0x17120f, 0.6)
def leather_red(): return mat('leather_red', 0x5a0f0c, 0.6)
def liner():       return mat('cabin_liner', 0x0d0c0b, 0.9, cull=True)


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
    """attach ob under parent without moving it (every object here has identity rotation and scale)"""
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


def mesh_object(name, verts, faces, mats, face_mats=None, smooth_shade=True, origin=None, parent=None, sharp=None):
    """a mesh object; verts are in car space. origin: the object's location (the mesh is shifted so the object
    sits there with identity rotation and scale)."""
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
# keys along the car, front (-2.25) to tail (+2.25)
fW = curve([(-2.25, 0.46), (-2.22, 0.76), (-2.1, 0.87), (-1.8, 0.93), (-1.35, 0.958), (-0.95, 0.945),
            (-0.5, 0.91), (0.05, 0.895), (0.55, 0.93), (0.95, 0.972), (1.35, 0.985), (1.75, 0.968),
            (2.05, 0.925), (2.18, 0.86), (2.235, 0.76), (2.25, 0.58)])            # half width at the widest point
fF = curve([(-2.25, 0.30), (-2.215, 0.18), (-2.1, 0.135), (-1.9, 0.12), (1.7, 0.125), (2.0, 0.18),
            (2.2, 0.26), (2.25, 0.42)])                            # floor
fS = curve([(-2.25, 0.33), (-2.215, 0.35), (-1.9, 0.45), (-1.35, 0.53), (-0.6, 0.52), (0.4, 0.54),
            (1.35, 0.60), (2.0, 0.62), (2.215, 0.60), (2.25, 0.56)])   # height of the widest point
fD = curve([(-2.25, 0.39), (-2.215, 0.48), (-2.05, 0.575), (-1.7, 0.73), (-1.35, 0.80), (-1.0, 0.775),
            (-0.6, 0.74), (-0.1, 0.77), (0.5, 0.83), (1.0, 0.905), (1.4, 0.925), (1.9, 0.92),
            (2.15, 0.93), (2.215, 0.90), (2.25, 0.64)])            # fender crest / shoulder
fC = curve([(-2.25, 0.39), (-2.215, 0.46), (-2.05, 0.53), (-1.6, 0.635), (-1.35, 0.67), (-1.0, 0.70), (-0.66, 0.735),
            (-0.45, 0.85), (-0.2, 1.03), (0.05, 1.165), (0.3, 1.215), (0.55, 1.205), (0.8, 1.15),
            (1.1, 1.06), (1.5, 0.985), (1.9, 0.935), (2.12, 0.975), (2.2, 0.975), (2.225, 0.93), (2.25, 0.66)])  # centre top
fCab = curve([(-0.78, 0.0), (-0.64, 1.0), (0.78, 1.0), (1.4, 0.0)])   # 1 where there is a glasshouse
fGR = curve([(-0.66, 0.70), (-0.3, 0.62), (0.05, 0.57), (0.5, 0.555), (1.0, 0.52), (1.4, 0.45)])  # roof edge


def dent(y, s):
    """the side air intake in front of each rear wheel (mid-engine), pressed into the body"""
    a = smooth(0.64, 0.80, y) * (1 - smooth(0.97, 1.05, y))
    top = 4.1 + 0.45 * smooth(0.64, 1.0, y)          # the scoop opens up toward the back
    bot = 3.0 - 0.35 * smooth(0.64, 1.0, y)
    b = smooth(bot - 0.3, bot, s) * (1 - smooth(top, top + 0.3, s))
    return 0.06 * a * b


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.80, zF)
    C = (W * 0.975, zF + (zS - zF) * 0.5)
    D = (W, zS)
    E = (W * 0.975, zS + (zD - zS) * 0.72)
    F = (W * 0.895, zD)
    Kd = (W * 0.62, zC + (zD - zC) * 0.42)
    gB = min(0.80, W * 0.865)
    Kc = (gB, zD + 0.012)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.30, zC + (zD - zC) * 0.08)
    Lc = (min(fGR(y), K[0] - 0.05), K[1] + (zC - K[1]) * 0.86)
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
SEG_N = [6, 4, 4, 4, 3, 5, 8, 8]          # samples per section segment (A-B, B-C, ... L-J)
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
    P = [(-P[1][0], P[1][1])] + P + [(-P[7][0], P[7][1])]     # mirrored neighbours: flat across the middle
    i = min(int(s), NSEG - 1)
    return cr(P[i], P[i + 1], P[i + 2], P[i + 3], s - i)


def S(y, s, side=1):
    x, z = section(y, s)
    x = max(0.0, x - dent(y, s))
    return Vector((x * side, y, z))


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


# stations: denser at the nose and tail, where the sections close
NST = 150
STATIONS = []
for j in range(NST + 1):
    t = j / NST
    f = 0.5 * t + 0.5 * (0.5 - 0.5 * math.cos(math.pi * t))
    STATIONS.append(-2.25 + 4.5 * f)

# ------------------------------------------------------------------------------------------------ parts of the body
P_CHASSIS, P_BUMPF, P_BUMPR, P_BONNET, P_BOOT, P_DOOR_D, P_DOOR_P, P_WS, P_WSR, P_WIN_D, P_WIN_P = range(11)
PANELS = {P_BUMPF: 'bumper_f', P_BUMPR: 'bumper_r', P_BONNET: 'bonnet', P_BOOT: 'boot',
          P_DOOR_D: 'door_dside_f', P_DOOR_P: 'door_pside_f'}
GLASS = {P_WS: 'windscreen', P_WSR: 'windscreen_r', P_WIN_D: 'window_lf', P_WIN_P: 'window_rf'}
Y_BUMPF, Y_BUMPR = -1.93, 1.985
Y_DOOR0, Y_DOOR1 = -0.56, 0.60
Y_BON0, Y_BON1 = -1.93, -0.72
Y_BOOT0, Y_BOOT1 = 1.06, 1.985


def classify(y, s, x):
    side = 1 if x >= 0 else -1
    if y < Y_BUMPF:
        return P_BUMPF
    if y > Y_BUMPR:
        return P_BUMPR
    if Y_BON0 < y < Y_BON1 and s > 6.0:
        return P_BONNET
    if -0.62 < y < 0.035 and s > 7.06:
        return P_WS
    if 0.74 < y < 0.98 and s > 7.12:
        return P_WSR
    if Y_BOOT0 < y < Y_BOOT1 and s > 6.05:
        return P_BOOT
    if -0.47 < y < 0.58 and 6.12 < s < 6.94:
        return P_WIN_D if side > 0 else P_WIN_P
    if Y_DOOR0 < y < Y_DOOR1 and 1.55 < s < 6.0:
        return P_DOOR_D if side > 0 else P_DOOR_P
    return P_CHASSIS


M_PAINT, M_MATTE, M_BLACK, M_WELL = range(4)


def surface_material(y, s):
    if s < 1.0:
        return M_MATTE                                   # underside
    if dent(y, s) > 0.042:
        return M_BLACK                                   # inside the side intakes
    if y < -2.13 and 1.15 < s < 3.25:
        return M_BLACK                                   # front intakes / grille
    if y > 2.17 and 0.9 < s < 2.6:
        return M_MATTE                                   # diffuser surround
    if 7.0 < s and 0.98 < y < 1.06:
        return M_BLACK                                   # louvre band behind the rear window
    return M_PAINT


def build_body():
    ring = len(S_VALUES)                  # half section, s = 0 .. 8
    full = ring * 2 - 2                   # both sides: right half, then the left half back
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
            sa, sb = order[k][0], order[k2][0]
            s = (sa + sb) / 2
            cx = sum(verts[i].x for i in q) / 4
            parts.append(classify(y, s, cx))
            fm.append(surface_material(y, s))
    # caps: nose and tail fans
    for a, flip in ((0, False), (len(STATIONS) - 1, True)):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            f = (c, a * full + (k + 1) % full, a * full + k)
            faces.append(f[::-1] if flip else f)
            parts.append(P_BUMPF if a == 0 else P_BUMPR)
            fm.append(M_PAINT)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (paint(), matte(), black(), well()):
        me.materials.append(m)
    attr = me.attributes.new('part', 'INT', 'FACE')
    for i, p in enumerate(parts):
        attr.data[i].value = p
    for p, i in zip(me.polygons, fm):
        p.material_index = i
        p.use_smooth = True
    me.normals_split_custom_set(None) if False else None
    ob = bpy.data.objects.new('body', me)
    link(ob)
    # make the normals consistent (outward)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    return ob


def cut_arches(body):
    """boolean the four wheel arches out of the body (EXACT; the wells take the cutters' dark material)"""
    coll = bpy.data.collections.new('arch_cutters')
    cutters = []
    for yc in (YF, YR):
        for side in (1, -1):
            bm = bmesh.new()
            r = ARCH + (0.008 if yc == YR else 0.0)
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=72, radius1=r, radius2=r, depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Vector((0, 1, 0)).to_track_quat('Z', 'Y').to_matrix() if False else
                             __import__('mathutils').Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.685 + 0.45), yc, WR + 0.01))
            me = bpy.data.meshes.new('cut'); bm.to_mesh(me); bm.free()
            me.materials.append(well())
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


def extract(src, keep, name, origin=None, parent=None, offset=0.0, shrink=0.0, mats=None):
    """a new object from the faces of src for which keep(face) is true. offset pushes it out along its normals,
    shrink pulls its open border in along the surface (a panel gap)."""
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
    o = Vector(origin) if origin else Vector((0, 0, 0))
    for v in bm.verts:
        v.co -= o
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in (mats or src.data.materials):
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob, parent)


# ------------------------------------------------------------------------------------------------ surface patches

def patch(name, y0, y1, s0, s1, off, mats, ny=24, ns=8, side=1, parent=None, face_mat=None):
    """a sheet lying on the body S(y, s), pushed out by off: lamps, lenses, vents. s0/s1 may depend on y."""
    s0f = s0 if callable(s0) else (lambda y, v=s0: v)
    s1f = s1 if callable(s1) else (lambda y, v=s1: v)
    verts = []
    for a in range(ny + 1):
        y = y0 + (y1 - y0) * a / ny
        for b in range(ns + 1):
            s = s0f(y) + (s1f(y) - s0f(y)) * b / ns
            verts.append(S(y, s, side) + normal(y, s, side) * off)
    faces = grid_faces(ny + 1, ns + 1)
    # orient outward
    p = verts[faces[0][0]]; n = (verts[faces[0][1]] - p).cross(verts[faces[0][3]] - p)
    y = y0; s = s0f(y)
    if n.dot(normal(y, s, side)) < 0:
        faces = [f[::-1] for f in faces]
    fmats = [face_mat(i) for i in range(len(faces))] if face_mat else None
    return mesh_object(name, verts, faces, mats, fmats, parent=parent)


# ------------------------------------------------------------------------------------------------ wheels

def revolve(profile, segs, side):
    """profile: (w, r) points; w along the axle (+ = outward), r radius. returns verts, faces around +-X"""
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


def build_wheel(name, yc, side, front, parent):
    centre = Vector((side * (TF if front else TR), yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(v + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    # tyre: sidewalls with a slight bulge, a tread with four grooves
    prof = [(-h + 0.012, 0.252), (-h - 0.002, 0.275), (-h - 0.004, 0.305), (-h + 0.004, 0.328), (-h + 0.02, 0.338)]
    for g in (-0.075, -0.025, 0.025, 0.075):
        prof += [(g - 0.012, WR), (g - 0.008, WR - 0.006), (g + 0.008, WR - 0.006), (g + 0.012, WR)]
    prof += [(h - 0.02, 0.338), (h - 0.004, 0.328), (h + 0.004, 0.305), (h + 0.002, 0.275), (h - 0.012, 0.252)]
    add(*revolve(prof, 64, side), 0)
    # rim barrel and outer lip
    add(*revolve([(h - 0.012, 0.252), (h - 0.004, 0.247), (h - 0.006, 0.236), (h - 0.03, 0.232), (-h + 0.02, 0.232),
                  (-h + 0.01, 0.25)], 64, side), 1)
    # face: a shallow dish from the lip to the hub
    add(*revolve([(h - 0.03, 0.232), (h - 0.05, 0.226)], 64, side), 2)
    # hub and centre cap
    add(*revolve([(h - 0.07, 0.075), (h - 0.045, 0.072), (h - 0.035, 0.06), (h - 0.03, 0.03), (h - 0.03, 0.0)], 32, side), 1)
    # ten twisted spokes in five pairs
    for k in range(5):
        for twin in (-1, 1):
            a = 2 * math.pi * k / 5 + twin * 0.085
            ring = []
            for t, (r, w, wd, dp) in enumerate([(0.07, h - 0.04, 0.022, 0.03), (0.15, h - 0.05, 0.016, 0.028),
                                                (0.228, h - 0.04, 0.020, 0.026)]):
                aa = a + twin * 0.16 * (r - 0.07) / 0.16
                c, s_ = math.cos(aa), math.sin(aa)
                tang = Vector((0, -s_, c))
                rad = Vector((0, c, s_))
                p = rad * r
                ring.append([Vector((side * (w + dp / 2), 0, 0)) + p + tang * wd,
                             Vector((side * (w + dp / 2), 0, 0)) + p - tang * wd,
                             Vector((side * (w - dp / 2), 0, 0)) + p - tang * wd,
                             Vector((side * (w - dp / 2), 0, 0)) + p + tang * wd])
            verts = [v for r_ in ring for v in r_]
            faces = grid_faces(3, 4, wrap=True)
            faces += [(0, 1, 2, 3)[::-1], (8, 9, 10, 11)]
            if side < 0:
                faces = [f[::-1] for f in faces]
            add(verts, faces, 1)
    # brake disc (drilled look via a darker band) and caliper
    add(*revolve([(-0.03, 0.06), (-0.03, 0.19), (0.0, 0.19), (0.0, 0.06)], 48, side), 3)
    cal = []
    for t in range(9):
        a = math.radians(95 + 70 * t / 8) if yc < 0 else math.radians(15 + 70 * t / 8)
        c, s_ = math.cos(a), math.sin(a)
        for r, w in ((0.145, -0.05), (0.205, -0.05), (0.205, 0.022), (0.145, 0.022)):
            cal.append(Vector((side * w, -c * r if yc < 0 else c * r, s_ * r)))
    faces = grid_faces(9, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (32, 33, 34, 35)]
    if side < 0:
        faces = [f[::-1] for f in faces]
    add(cal, faces, 4)
    ob = mesh_object(name, V, F, [tyre(), rim(), rim_dark(), disc(), caliper()], FM, origin=centre, parent=parent,
                     sharp=50)
    return ob


# ------------------------------------------------------------------------------------------------ small parts

def tube(name, a, b, r, mats, segs=24, parent=None, face_mat=None):
    """a capped cylinder from a to b"""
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


def assemble(name, pieces, mats, origin=None, parent=None, sharp=40):
    V, F, FM = [], [], []
    for (verts, faces), mi in pieces:
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))
    return mesh_object(name, V, F, mats, FM, origin=origin, parent=parent, sharp=sharp)


def box(c, h):
    c, h = Vector(c), Vector(h)
    vs = [c + Vector((sx * h.x, sy * h.y, sz * h.z)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    fs = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return vs, fs


def ellipsoid(c, r, segs=20, rings=12):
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


def rounded_rect(cx, cy, cz, hw, hh, axis, n=6, r=0.3):
    """a rounded rectangle ring in the plane normal to axis ('x' or 'y'); hw along the other horizontal, hh up"""
    pts = []
    rr = min(hw, hh) * r
    corners = [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)]
    for ux, uz, a0 in corners:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            u, w = ux + rr * math.cos(a), uz + rr * math.sin(a)
            pts.append((cx + u, cy, cz + w) if axis == 'y' else (cx, cy + u, cz + w) if axis == 'x' else (cx + u, cy + w, cz))
    return pts


# ------------------------------------------------------------------------------------------------ build

body = build_body()
cut_arches(body)

PART = lambda want: (lambda f, L: f[L] == want)
NOT_GLASS = lambda f, L: f[L] not in GLASS
chassis = extract(body, NOT_GLASS, 'chassis')
# the chassis is the root; under the panels its faces turn into the dark panel-gap colour
gap_index = len(chassis.data.materials)
chassis.data.materials.append(gap())
bm = bmesh.new(); bm.from_mesh(chassis.data)
L = bm.faces.layers.int.get('part')
for f in bm.faces:
    if f[L] in PANELS:
        f.material_index = gap_index
bm.to_mesh(chassis.data); bm.free()


def zc(y): return fC(y)


hinges = {
    P_DOOR_D: S(Y_DOOR0 + 0.02, 4.2, 1), P_DOOR_P: S(Y_DOOR0 + 0.02, 4.2, -1),
    P_BONNET: Vector((0, Y_BON1, zc(Y_BON1))), P_BOOT: Vector((0, Y_BOOT0, zc(Y_BOOT0))),
    P_BUMPF: Vector((0, Y_BUMPF, 0.4)), P_BUMPR: Vector((0, Y_BUMPR, 0.5)),
}
panels = {}
for p, name in PANELS.items():
    panels[p] = extract(body, PART(p), name, origin=hinges[p], parent=chassis, offset=0.0025, shrink=0.0035)
for p, name in GLASS.items():
    parent = panels[P_DOOR_D] if p == P_WIN_D else panels[P_DOOR_P] if p == P_WIN_P else chassis
    extract(body, PART(p), name, parent=parent, offset=0.0015, mats=[glass()])
# the glasshouse frames: a black band round each glass opening
bpy.data.meshes.remove(body.data)


# cabin liner: the inside of the glasshouse is dark, not red (the paint is single-sided)
lv = []
ys = [y for y in STATIONS if -0.66 < y < 1.05]
for y in ys:
    for s in S_VALUES:
        lv.append(S(y, s, 1) - normal(y, s, 1) * 0.02)
    for s in reversed(S_VALUES[1:-1]):
        lv.append(S(y, s, -1) - normal(y, s, -1) * 0.02)
n = 2 * len(S_VALUES) - 2
order = [(s_, 1) for s_ in S_VALUES] + [(s_, -1) for s_ in reversed(S_VALUES[1:-1])]
lf = []
for a in range(len(ys) - 1):          # leave the window openings clear, so the driver can see out
    for k in range(n):
        k2 = (k + 1) % n
        part = classify((ys[a] + ys[a + 1]) / 2, (order[k][0] + order[k2][0]) / 2, order[k][1])
        if part not in GLASS:
            lf.append((a * n + k, a * n + k2, (a + 1) * n + k2, (a + 1) * n + k))
mesh_object('cabin_liner', lv, lf, [liner()], parent=chassis)
# make the liner face inward
me = bpy.data.objects['cabin_liner'].data
bm = bmesh.new(); bm.from_mesh(me)
bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
bmesh.ops.reverse_faces(bm, faces=bm.faces)
bm.to_mesh(me); bm.free()

# ---- lamps: swept headlights on the front corners, twin round tail lights
for side, nm in ((1, 'headlight_l'), (-1, 'headlight_r')):
    hl = patch(nm, -2.09, -1.66, lambda y: 3.85 + 1.05 * smooth(-2.09, -1.66, y),
               lambda y: 4.95 + 0.55 * smooth(-2.09, -1.66, y), 0.004, [lens(), lamp(), chrome()], ny=20, ns=6,
               side=side, parent=chassis, face_mat=lambda i: 1 if i % 6 == 0 else 2 if i % 6 == 3 else 0)
for side, nm in ((1, 'taillight_l'), (-1, 'taillight_r')):
    pieces = []
    for xc in (0.50, 0.74):
        z = 0.80
        y0 = 2.195
        pieces.append((tube('', (side * xc, y0 - 0.02, z), (side * xc, y0 + 0.045, z), 0.072, None, 32), 1))
        pieces.append((tube('', (side * xc, y0 - 0.02, z), (side * xc, y0 + 0.052, z), 0.05, None, 32), 2))
    assemble(nm, pieces, [black(), black(), tail()], parent=chassis)

# ---- exhaust: four tips in the diffuser
pieces = []
for xc in (-0.36, -0.22, 0.22, 0.36):
    pieces.append((tube('', (xc, 2.02, 0.33), (xc, 2.285, 0.33), 0.042, None, 28), 0))
    pieces.append((tube('', (xc, 2.03, 0.33), (xc, 2.29, 0.33), 0.033, None, 28), 1))
assemble('exhaust', pieces, [chrome(), well()], parent=chassis)

# ---- aero: splitter, diffuser strakes, ducktail lip
pieces = [(box((0, -2.07, 0.125), (0.70, 0.13, 0.01)), 0)]
for xc in (-0.62, -0.45, 0.45, 0.62):
    pieces.append((box((xc, 2.11, 0.225), (0.008, 0.12, 0.06)), 0))
assemble('misc_a', pieces, [matte()], parent=chassis)
# engine-lid louvres: three dark slots across the boot, children of the boot so they open with it
for i in range(3):
    y0 = 1.34 + 0.13 * i
    patch(f'louvre_{i}', y0, y0 + 0.05, 6.55, 8.0, 0.004, [black()], ny=3, ns=10, parent=panels[P_BOOT])
    patch(f'louvre_{i}b', y0, y0 + 0.05, 6.55, 8.0, 0.004, [black()], ny=3, ns=10, side=-1, parent=panels[P_BOOT])

# ---- mirrors on the doors
for side, door, nm in ((1, panels[P_DOOR_D], 'mirror_l'), (-1, panels[P_DOOR_P], 'mirror_r')):
    k = Vector(S(-0.40, 6.0, side))
    pieces = [(ellipsoid(k + Vector((side * 0.12, 0.02, 0.07)), (0.085, 0.05, 0.042)), 0),
              (box(k + Vector((side * 0.045, 0.03, 0.035)), (0.04, 0.012, 0.03)), 1),
              (ellipsoid(k + Vector((side * 0.12, 0.052, 0.07)), (0.07, 0.02, 0.032)), 2)]
    ob = assemble(nm, pieces, [paint(), black(), chrome()], origin=world_loc(door) + Vector((side * 0.1, 0.1, 0.25)), parent=door, sharp=60)

# ---- interior: tub floor, seats, dashboard, steering wheel, bulkhead
pieces = [(box((0, 0.0, 0.17), (0.78, 0.66, 0.03)), 0),
          (box((0, 0.74, 0.58), (0.62, 0.03, 0.37)), 0),
          (box((0, -0.03, 0.25), (0.11, 0.55, 0.12)), 0)]          # centre tunnel
for xc in (0.37, -0.37):
    cushion = [rounded_rect(xc, 0.05, z, 0.21, 0.26, 'z', r=0.4) for z in (0.20, 0.27, 0.30)]
    pieces.append((loft_rings(cushion), 1))
    back = [rounded_rect(xc, 0.33 + 0.16 * t, 0.26 + 0.58 * t, 0.21 - 0.05 * t * t, 0.07, 'z', r=0.6)
            for t in (0.0, 0.3, 0.6, 0.85, 1.0)]
    pieces.append((loft_rings(back), 2))
dash = []
for t in range(7):
    x = -0.76 + 1.52 * t / 6
    dash.append([(x, -0.62, 0.62), (x, -0.36, 0.66), (x, -0.30, 0.74), (x, -0.40, 0.80), (x, -0.66, 0.79)])
dv = [Vector(p) for r in dash for p in r]
df = grid_faces(7, 5, wrap=True)
pieces.append(((dv, df), 0))
interior = assemble('interior', pieces, [leather(), leather(), leather_red()], parent=chassis, sharp=60)

wheel = []
c = Vector((0.37, -0.27, 0.72))
tilt = math.radians(22)
for k in range(36):
    a = 2 * math.pi * k / 36
    ring = []
    for j in range(8):
        b = 2 * math.pi * j / 8
        r = 0.175 + 0.017 * math.cos(b)
        p = Vector((r * math.cos(a), 0.017 * math.sin(b), r * math.sin(a)))
        p = Vector((p.x, p.y * math.cos(tilt) - p.z * math.sin(tilt), p.y * math.sin(tilt) + p.z * math.cos(tilt)))
        ring.append(c + p)
    wheel.append(ring)
wv = [p for r in wheel for p in r]
wf = grid_faces(36, 8, wrap=True)
wf += [(35 * 8 + j, 35 * 8 + (j + 1) % 8, (j + 1) % 8, j) for j in range(8)]
hub = tube('', c + Vector((0, 0.06, -0.02)), c + Vector((0, 0.0, 0.0)), 0.05, None, 20)
assemble('steeringw', [((wv, wf), 0), (hub, 0)], [leather()], origin=c, parent=chassis, sharp=70)   # origin on the hub

# ---- wheels
for nm, yc, side, front in (('wheel_lf', YF, 1, True), ('wheel_rf', YF, -1, True),
                            ('wheel_lr', YR, 1, False), ('wheel_rr', YR, -1, False)):
    build_wheel(nm, yc, side, front, chassis)

# ---- close-up exterior and cockpit details, merged by material by the game loader
alloy = mat('brushed_alloy', 0x858b92, 0.32, 0.85)
stitch = mat('stitching', 0xb67a66, 0.8)
screen = mat('instrument_glow', 0x96d8ff, 0.35, emit=0.65)
carbon = mat('carbon_trim', 0x20242a, 0.42, 0.3)

def detail(name, pieces, mats, parent=chassis):
    ob = assemble(name, pieces, mats, parent=parent)
    bevel = ob.modifiers.new('machined_edges', 'BEVEL')
    bevel.width = 0.002
    bevel.segments = 2
    return ob

# Three recessed instruments, visible above the steering hub from the driver's eye.
pieces = [(box((0.37, -0.43, 0.825), (0.205, 0.035, 0.064)), 0)]
for xc, radius in ((0.25, 0.043), (0.37, 0.055), (0.49, 0.043)):
    pieces.append((tube('', (xc, -0.40, 0.827), (xc, -0.389, 0.827), radius, None, 32), 1))
    pieces.append((tube('', (xc, -0.388, 0.827), (xc, -0.383, 0.827), radius * 0.89, None, 32), 0))
    for k in range(11):
        a = math.radians(-210 + k * 24)
        p = Vector((xc + math.cos(a) * radius * 0.76, -0.378, 0.827 + math.sin(a) * radius * 0.76))
        q = Vector((xc + math.cos(a) * radius * 0.9, -0.378, 0.827 + math.sin(a) * radius * 0.9))
        pieces.append((tube('', p, q, 0.0015, None, 5), 2))
    pieces.append((tube('', (xc, -0.375, 0.827), (xc - radius * 0.55, -0.375, 0.827 - radius * 0.35), 0.002, None, 6), 3))
detail('instrument_cluster', pieces, [black(), alloy, screen, caliper()])

# Centre screen, machined rotary controls, vents and console switches.
pieces = [(box((-0.03, -0.315, 0.705), (0.095, 0.012, 0.055)), 0),
          (box((-0.03, -0.30, 0.71), (0.081, 0.002, 0.037)), 2),
          (box((0, -0.10, 0.385), (0.095, 0.25, 0.012)), 3)]
for xc in (-0.65, -0.2, 0.1, 0.66):
    pieces.append((box((xc, -0.305, 0.753), (0.05, 0.012, 0.024)), 1))
    for z in (0.739, 0.751, 0.763):
        pieces.append((box((xc, -0.29, z), (0.043, 0.003, 0.002)), 0))
for xc in (-0.08, 0, 0.08):
    pieces.append((tube('', (xc, -0.31, 0.61), (xc, -0.285, 0.61), 0.018, None, 16), 0))
for y in (-0.22, -0.15, -0.08):
    pieces.append((box((0, y, 0.405), (0.025, 0.016, 0.006)), 0))
pieces.append((ellipsoid((0, 0.12, 0.425), (0.038, 0.075, 0.025)), 1))
detail('centre_console', pieces, [alloy, black(), screen, carbon])

# Door cards follow the existing hinges, including handles, speakers and upholstery seams.
for side, door in ((1, panels[P_DOOR_D]), (-1, panels[P_DOOR_P])):
    pieces = [(box((side * 0.68, 0.05, 0.48), (0.025, 0.35, 0.15)), 0),
              (box((side * 0.645, -0.02, 0.54), (0.025, 0.17, 0.023)), 1),
              (box((side * 0.64, -0.18, 0.64), (0.012, 0.055, 0.012)), 2)]
    for z in (0.43, 0.61):
        pieces.append((tube('', (side * 0.65, -0.26, z), (side * 0.65, 0.30, z), 0.0015, None, 5), 3))
    for y in (0.18, 0.20, 0.22, 0.24, 0.26):
        pieces.append((box((side * 0.648, y, 0.4), (0.003, 0.003, 0.042)), 1))
    detail('door_card_' + str(side), pieces, [leather_red(), black(), alloy, stitch], door)

pieces = []
for xc in (-0.37, 0.37):
    pieces.append((ellipsoid((xc, 0.48, 0.86), (0.13, 0.065, 0.10)), 0))
    for dx in (-0.15, 0.15):
        pieces.append((tube('', (xc + dx, -0.15, 0.308), (xc + dx, 0.24, 0.308), 0.0017, None, 5), 1))
        pieces.append((tube('', (xc + dx, 0.31, 0.4), (xc + dx * 0.75, 0.43, 0.77), 0.0017, None, 5), 1))
detail('seat_headrests_and_stitching', pieces, [leather_red(), stitch])
# Steering spokes remain attached to the rotating wheel rather than the dashboard.
sw = bpy.data.objects['steeringw']
pieces = []
for side in (-1, 1):
    pieces.append((tube('', c + Vector((side * 0.04, 0, 0)), c + Vector((side * 0.15, 0, 0)), 0.012, None, 8), 0))
pieces.append((tube('', c + Vector((0, 0, -0.04)), c + Vector((0, 0.045, -0.14)), 0.013, None, 8), 0))
detail('steering_spokes', pieces, [alloy], sw)

# Intake mesh and sill blades give the nose and flanks real depth.
pieces = []
for x in [i * 0.055 for i in range(-10, 11)]:
    pieces.append((box((x, -2.19, 0.265), (0.003, 0.016, 0.055)), 0))
for z in (0.225, 0.265, 0.305):
    pieces.append((box((0, -2.195, z), (0.58, 0.008, 0.003)), 0))
for side in (-1, 1):
    pieces.append((box((side * 0.86, 0, 0.17), (0.025, 0.88, 0.018)), 1))
detail('intake_grille_and_sills', pieces, [black(), carbon])
# Small drilled rotor recesses add detail without expensive boolean cuts.
for wn in ('wheel_lf', 'wheel_rf', 'wheel_lr', 'wheel_rr'):
    wheel_ob = bpy.data.objects[wn]
    centre = world_loc(wheel_ob)
    side = 1 if centre.x > 0 else -1
    pieces = []
    for k in range(24):
        a = k * math.tau / 24
        p = centre + Vector((side * 0.005, math.cos(a) * 0.16, math.sin(a) * 0.16))
        pieces.append((tube('', p, p + Vector((side * 0.002, 0, 0)), 0.004, None, 6), 0))
    detail('rotor_recess_' + wn, pieces, [black()], wheel_ob)

# ---- collision proxy (hidden, not exported): a coarse hull of the body
cv = []
for y in [-2.22 + 4.44 * i / 14 for i in range(15)]:
    for s in (0, 1, 2, 3, 4, 5, 6, 7, 8):
        for side in (1, -1):
            cv.append(S(y, s, side))
bm = bmesh.new()
for v in cv:
    bm.verts.new(v)
bmesh.ops.convex_hull(bm, input=bm.verts)
me = bpy.data.meshes.new('chassis_col'); bm.to_mesh(me); bm.free()
col = bpy.data.objects.new('chassis_col', me)
link(col, chassis)
col.display_type = 'WIRE'
col.hide_render = True
col.hide_set(True)

# ---- tidy: outward normals, sharp creases kept, triangle count
for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    if ob.name not in ('cabin_liner', 'chassis_col', 'chassis') and ob.name not in PANELS.values() \
            and ob.name not in GLASS.values() and not ob.name.startswith('headlight'):
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data); bm.free()
    if ob.name in ('chassis', 'bonnet', 'boot', 'bumper_f', 'bumper_r', 'door_dside_f', 'door_pside_f'):
        ob.data.set_sharp_from_angle(angle=math.radians(52))

if FLIP:
    # GTA-native: front toward +Y. Turn every mesh half a turn about Z, keeping each origin (hinge, axle) on it.
    from mathutils import Matrix
    R = Matrix.Rotation(math.pi, 4, 'Z')
    bpy.context.view_layer.update()
    def depth(o):
        return 0 if o.parent is None else 1 + depth(o.parent)
    obs = sorted(scene.objects, key=depth)
    world = {o: R @ world_loc(o) for o in obs}
    for o in obs:
        if o.type == 'MESH':
            o.data.transform(R)
    for o in obs:
        o.location = world[o] - (world[o.parent] if o.parent else Vector((0, 0, 0)))

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH' and not ob.hide_render:
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
dims = chassis.dimensions
print(f'CAR STATS tris={tris} size={dims.x:.3f}x{dims.y:.3f}x{dims.z:.3f} objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True,
                          export_yup=True)
print('CAR OK ->', OUT)
