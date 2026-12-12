# An original one-box minivan / delivery van for the SEOUL game's traffic (short sloped nose, tall flat sides with
# a little tumblehome, sliding side doors, square tail with a big rear window), built in Blender from code.
#   * metres, 1:1 — 4.95 m long, 1.95 m wide, 1.98 m tall, 3.30 m wheelbase, 0.76 m x 0.22 m wheels
#   * front toward -Y, up +Z (glTF export turns it to +z forward, as the game expects), driver on +X
#   * named parts: body, door_dside_f / door_pside_f (origin on the front hinge line, with their window glass and
#     mirror), steeringw (origin on the hub), wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on each axle),
#     lamps, bumpers, trim and interior as further objects (merged by the game)
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/van.py -- \
#       src/public/models/cars/van.glb tools/blender/van.blend
#
# House style as car.py: the body is one closed lofted surface S(y, s) — at each station y a half cross-section
# runs from the middle of the floor (s=0) round the side to the middle of the roof (s=8) through nine control
# points driven along the car by monotone key curves. Wheel arches and window openings are cut with one EXACT
# boolean: the window cutters are boxes along the glass normal whose walls become the black window reveal and
# whose inner cap becomes the glass, so every pane fits its opening. Doors are lifted off the skin with a small
# shrink (the shut line), lamps / grille / bumpers / strips are sheets projected onto the body by ray casts.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix
from mathutils.bvhtree import BVHTree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/van.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

HL = 2.475                  # half length
WZ = 1.65                   # axle |y|
TRACK = 0.86                # wheel centre |x|
WR = 0.38                   # wheel radius
WW = 0.22                   # tyre width
ARCH = 0.445                # wheel-arch radius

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
    m.use_backface_culling = False
    MATS[name] = m
    return m


PAINT = mat('paint', 0x8c8f93, 0.35, 0.25)
GLASS = mat('glass', 0x1a2229, 0.05, alpha=0.42)
WHITE = mat('lamp_white', 0xf2f4fa, 0.15)
RED = mat('lamp_red', 0xd0140c, 0.25)
AMBER = mat('lamp_amber', 0xff8a10, 0.25)
CHROME = mat('chrome', 0xd4d7dc, 0.12, 1.0)
RIM = mat('rim', 0xa4a8ae, 0.32, 0.9)
TYRE = mat('tyre', 0x161616, 0.9)
BLACK = mat('trim_black', 0x111112, 0.55)
INTER = mat('interior', 0x2b2b2d, 0.8)
PLATE = mat('plate', 0xf2f2f0, 0.45)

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


def recalc(ob, inward=False):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if inward:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


def assemble(name, pieces, mats, origin=None, sharp=40, fix=True):
    V, F, FM = [], [], []
    for (verts, faces), mi in pieces:
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))
    ob = mesh_object(name, V, F, mats, FM, origin=origin, sharp=sharp)
    if fix:
        recalc(ob)
    return ob


def box(c, h):
    c, h = Vector(c), Vector(h)
    vs = [c + Vector((sx * h.x, sy * h.y, sz * h.z)) for sx in (-1, 1) for sy in (-1, 1) for sz in (-1, 1)]
    fs = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    return vs, fs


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


def loft_rings(rings, cap=True):
    n = len(rings[0])
    vs = [Vector(p) for r in rings for p in r]
    fs = grid_faces(len(rings), n, wrap=True)
    if cap:
        fs.append(tuple(range(n))[::-1])
        fs.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    return vs, fs


def rrect(hw, hh, r, n=4):
    """a rounded rectangle outline (2d, counter-clockwise) of half sizes hw x hh, corner radius r"""
    pts = []
    r = min(r, hw * 0.99, hh * 0.99)
    for cx, cy, a0 in ((hw - r, hh - r, 0), (-hw + r, hh - r, 90), (-hw + r, -hh + r, 180), (hw - r, -hh + r, 270)):
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            pts.append((cx + r * math.cos(a), cy + r * math.sin(a)))
    return pts


def rbox(c, hx, hy, hz, r, n=3):
    """a box with rounded vertical edges (rounded in x-y), from z = c.z - hz to c.z + hz"""
    c = Vector(c)
    ring = rrect(hx, hy, r, n)
    rings = [[(c.x + px, c.y + py, c.z + dz) for px, py in ring] for dz in (-hz, hz)]
    return loft_rings(rings)


# ------------------------------------------------------------------------------------------------ the body surface
fW = curve([(-HL, 0.80), (-2.45, 0.885), (-2.38, 0.935), (-2.2, 0.962), (-1.9, 0.975), (2.28, 0.975),
            (2.42, 0.958), (2.462, 0.925), (HL, 0.87)])                      # half width
fF = curve([(-HL, 0.44), (-2.44, 0.31), (-2.3, 0.25), (2.3, 0.25), (2.44, 0.31), (HL, 0.42)])   # floor
fC = curve([(-HL, 0.66), (-2.462, 0.78), (-2.42, 0.90), (-2.30, 0.985), (-2.1, 1.05), (-1.93, 1.10),
            (-1.60, 1.55), (-1.38, 1.86), (-1.18, 1.965), (-0.9, 1.98), (2.30, 1.98), (2.42, 1.958),
            (2.462, 1.91), (HL, 1.82)])                                    # centre top
fTB = curve([(-HL, 0.17), (-1.95, 0.16), (-1.3, 0.085), (HL, 0.085)])       # tumblehome over the side glass


def controls(y):
    W, zF, zT, tb = fW(y), fF(y), fC(y), fTB(y)
    zE = min(1.06, zT - 0.06)                 # beltline
    zW = min(0.80, zE - 0.10)                 # widest
    zG = max(zE + 0.06, zT - 0.26)            # top of the side glass / roof rail
    tb *= 0.3 + 0.7 * smooth(0.06, 0.45, zG - zE)   # little tumblehome where the glass is short (the A pillar foot)
    A = (0.0, zF)
    B = (W - 0.12, zF)
    C = (W - 0.012, zF + 0.09)
    D = (W, zW)
    E = (W - 0.004, zE)
    F = (W - tb, zG)
    G = (W - tb - 0.055, zT - 0.028)
    H = (min(W * 0.55, W - tb - 0.25), zT - 0.003)
    J = (0.0, zT)
    return [A, B, C, D, E, F, G, H, J]


NSEG = 8
SEG_N = [3, 3, 4, 4, 6, 3, 3, 4]          # samples per section segment (A-B, B-C, ... H-J)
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


# shut lines (constant y): front door hinge, B pillar, end of the sliding door
Y_D0, Y_D1, Y_S1 = -1.17, -0.29, 0.90
Z_DOOR_BOT_S, Z_DOOR_TOP_S = 2.0, 5.0 + 1 / 3


def stations():
    ys = []
    y = -HL
    while y < -1.2:
        ys.append(y); y += 0.034 if y < -2.2 else 0.05
    y = -1.2
    while y < 2.30:
        ys.append(y); y += 0.075
    y = 2.30
    while y < HL - 1e-6:
        ys.append(y); y += 0.03
    ys.append(HL)
    for k in (Y_D0, Y_D1, Y_S1, -1.97, -1.90):
        ys = [v for v in ys if abs(v - k) > 0.02] + [k]
    return sorted(ys)


STATIONS = stations()


def build_body():
    ring = len(S_VALUES)
    full = ring * 2 - 2
    order = [(s, 1) for s in S_VALUES] + [(s, -1) for s in reversed(S_VALUES[1:-1])]
    verts = [S(y, s, side) for y in STATIONS for s, side in order]
    faces, fm = [], []
    for a in range(len(STATIONS) - 1):
        for k in range(full):
            k2 = (k + 1) % full
            faces.append((a * full + k, a * full + k2, (a + 1) * full + k2, (a + 1) * full + k))
            s = (order[k][0] + order[k2][0]) / 2
            fm.append(1 if s < 1.5 else 0)          # underside / sill: black
    for a in (0, len(STATIONS) - 1):
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            faces.append((c, a * full + (k + 1) % full, a * full + k))
            fm.append(0)
    me = bpy.data.meshes.new('body')
    me.from_pydata(verts, [], faces)
    me.validate()
    for m in (PAINT, BLACK, GLASS):
        me.materials.append(m)
    for p, i in zip(me.polygons, fm):
        p.material_index = i
        p.use_smooth = True
    ob = link(bpy.data.objects.new('body', me))
    recalc(ob)
    return ob


body = build_body()
bvh0 = BVHTree.FromObject(body, bpy.context.evaluated_depsgraph_get())


def hit(origin, direction):
    loc, nor, idx, dist = bvh0.ray_cast(Vector(origin), Vector(direction).normalized())
    return loc, nor


# ------------------------------------------------------------------------------------------------ cutters

CUTTERS = []


def window_cutter(O, u, v, n, hw, hh, r, glass=True):
    """a box along n through the rounded rectangle (hw x hh in the u, v plane at O); its inner cap sits 2 cm
    below the deepest point of the skin inside the outline (so it always closes the opening)"""
    O, u, v, n = Vector(O), Vector(u).normalized(), Vector(v).normalized(), Vector(n).normalized()
    hs = []
    for a in range(-4, 5):
        for b in range(-4, 5):
            p = O + u * (hw * a / 4) + v * (hh * b / 4)
            loc, _ = hit(p + n * 5, -n)
            if loc is not None:
                hs.append((loc - O).dot(n))
    back, front = min(hs) - 0.022, max(hs) + 0.4
    ring = rrect(hw, hh, r, 5)
    verts = [O + u * a + v * b + n * d for d in (back, front) for a, b in ring]
    m = len(ring)
    faces = [(k, (k + 1) % m, m + (k + 1) % m, m + k) for k in range(m)]
    faces.append(tuple(range(m))[::-1]); faces.append(tuple(range(m, 2 * m)))
    me = bpy.data.meshes.new('cut'); me.from_pydata(verts, [], faces); me.validate()
    me.materials.append(BLACK); me.materials.append(GLASS)
    ob = bpy.data.objects.new('cut', me)
    recalc_mesh = bmesh.new(); recalc_mesh.from_mesh(me)
    bmesh.ops.recalc_face_normals(recalc_mesh, faces=recalc_mesh.faces)
    recalc_mesh.to_mesh(me); recalc_mesh.free()
    # the inner cap: the face whose centre is deepest along n
    best = min(me.polygons, key=lambda p: Vector(p.center).dot(n))
    best.material_index = 1 if glass else 0
    CUTTERS.append(ob)
    return ob


def arch_cutter(yc, side):
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=44, radius1=ARCH, radius2=ARCH, depth=1.0)
    bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
    bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.62 + 0.5), yc, WR + 0.02))
    me = bpy.data.meshes.new('cut'); bm.to_mesh(me); bm.free()
    me.materials.append(BLACK)
    CUTTERS.append(bpy.data.objects.new('cut', me))


for yc in (-WZ, WZ):
    for side in (1, -1):
        arch_cutter(yc, side)

# windscreen: a plane through the centre line from the scuttle to the roof
P0 = Vector((0, -1.845, fC(-1.845)))
P1 = Vector((0, -1.33, fC(-1.33)))
vv = (P1 - P0).normalized()
nn = Vector((1, 0, 0)).cross(vv)
if nn.y > 0:
    nn = -nn
window_cutter((P0 + P1) / 2, (1, 0, 0), vv, nn, 0.655, (P1 - P0).length / 2, 0.09)
# side glass: front door, sliding door, rear quarter (both sides)
ZW0, ZW1 = 1.12, 1.70
for side in (1, -1):
    for y0, y1 in ((-1.09, -0.37), (-0.20, 0.80), (0.99, 2.22)):
        window_cutter((0, (y0 + y1) / 2, (ZW0 + ZW1) / 2), (0, 1, 0), (0, 0, 1), (side, 0, 0),
                      (y1 - y0) / 2, (ZW1 - ZW0) / 2, 0.07)
# rear window (the tailgate)
window_cutter((0, 0, 1.45), (1, 0, 0), (0, 0, 1), (0, 1, 0), 0.72, 0.31, 0.08)


def cut(body):
    coll = bpy.data.collections.new('cutters')
    for c in CUTTERS:
        coll.objects.link(c)
    mod = body.modifiers.new('cuts', 'BOOLEAN')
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
    for c in CUTTERS:
        bpy.data.meshes.remove(c.data)
    bpy.data.collections.remove(coll)
    # keep the three slots paint / black / glass, map whatever the boolean appended back onto them
    slot = {m.name: i for i, m in enumerate(me.materials)}
    remap = {i: (0 if m.name == 'paint' else 2 if m.name == 'glass' else 1) for i, m in enumerate(me.materials)}
    for p in me.polygons:
        p.material_index = remap.get(p.material_index, 1)
        p.use_smooth = True
    while len(me.materials) > 3:
        me.materials.pop()
    me.materials[0], me.materials[1], me.materials[2] = PAINT, BLACK, GLASS


cut(body)

# ------------------------------------------------------------------------------------------------ doors


def z_of(s, y=-0.5):
    return section(y, s)[1]


ZB = z_of(Z_DOOR_BOT_S)
ZT = z_of(Z_DOOR_TOP_S)
REGIONS = {'door_dside_f': (1, Y_D0, Y_D1), 'door_pside_f': (-1, Y_D0, Y_D1),
           'slide_l': (1, Y_D1, Y_S1), 'slide_r': (-1, Y_D1, Y_S1)}


def region_of(c):
    for nm, (side, y0, y1) in REGIONS.items():
        if c.x * side > 0.5 and y0 < c.y < y1 and ZB < c.z < ZT:
            return nm
    return None


def lift(name, origin, offset=0.003, shrink=0.004):
    bm = bmesh.new(); bm.from_mesh(body.data)
    dead = [f for f in bm.faces if region_of(f.calc_center_median()) != name]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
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
    bm.normal_update()
    for v in bm.verts:
        v.co += v.normal * offset
    o = Vector(origin)
    for v in bm.verts:
        v.co -= o
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in (PAINT, BLACK, GLASS):
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob)


doors = {}
for nm, (side, y0, y1) in REGIONS.items():
    hinge = S(y0, 4.0, side)
    hinge.y = y0
    doors[nm] = lift(nm, hinge)

# the skin under the doors turns dark (the shut-line gap); the door's own glass and reveal leave the body
bm = bmesh.new(); bm.from_mesh(body.data)
dead = []
for f in bm.faces:
    if region_of(f.calc_center_median()):
        if f.material_index == 0:
            f.material_index = 1
        else:
            dead.append(f)
bmesh.ops.delete(bm, geom=dead, context='FACES')
bm.to_mesh(body.data); bm.free()
body.data.set_sharp_from_angle(angle=math.radians(50))
for d in doors.values():
    d.data.set_sharp_from_angle(angle=math.radians(50))

# ------------------------------------------------------------------------------------------------ projected sheets


def superellipse(a, b, p):
    m = max(abs(a), abs(b))
    if m < 1e-9:
        return 0.0, 0.0
    dx, dy = a / m, b / m
    k = 1.0 / ((abs(dx) ** p + abs(dy) ** p) ** (1.0 / p))
    return a * k, b * k


AX = {'+y': Vector((0, 1, 0)), '-y': Vector((0, -1, 0)), '+x': Vector((1, 0, 0)), '-x': Vector((-1, 0, 0))}


def sheet(c, hw, hh, look, off, nu=8, nv=4, p=6.0, wall=0.006, fmat=None):
    """a sheet projected onto the body: look is the direction the ray travels ('+y' hits the front from ahead).
    c = (u, v) centre in the plane across the ray: for y rays (x, z); for x rays (y, z). Returns verts, faces,
    face material indices."""
    d = AX[look]
    verts, ok = [], True
    for j in range(nv + 1):
        for i in range(nu + 1):
            a, b = superellipse(-1 + 2 * i / nu, -1 + 2 * j / nv, p)
            uu, vv_ = c[0] + a * hw, c[1] + b * hh
            o = Vector((uu, 0, vv_)) if look in ('+y', '-y') else Vector((0, uu, vv_))
            o -= d * 6
            loc, nor = hit(o, d)
            if loc is None:
                loc, nor = o + d * 6, -d
            if nor.dot(d) > 0:
                nor = -nor
            verts.append((loc, nor))
    cols = nu + 1
    V = [l + n * off for l, n in verts]
    F = grid_faces(nv + 1, cols)
    FM = [fmat(fi % nu, fi // nu) if fmat else 0 for fi in range(len(F))]
    # orient the top toward the viewer
    f0 = F[0]
    nrm = (V[f0[1]] - V[f0[0]]).cross(V[f0[3]] - V[f0[0]])
    if nrm.dot(-d) < 0:
        F = [f[::-1] for f in F]
    if wall:
        ring = [(0, i) for i in range(nu)] + [(j, nu) for j in range(nv)] + \
               [(nv, i) for i in range(nu, 0, -1)] + [(j, 0) for j in range(nv, 0, -1)]
        base = len(V)
        for j, i in ring:
            l, n = verts[j * cols + i]
            V.append(l - n * 0.004)
        m = len(ring)
        wf = []
        for k in range(m):
            a0, b0 = ring[k], ring[(k + 1) % m]
            ia, ib = a0[0] * cols + a0[1], b0[0] * cols + b0[1]
            wf.append((ia, base + k, base + (k + 1) % m, ib))
        # orient walls to match
        f = wf[0]
        cen = sum((V[i] for i in range(base)), Vector()) / base
        nrm = (V[f[1]] - V[f[0]]).cross(V[f[3]] - V[f[0]])
        mid = (V[f[0]] + V[f[3]]) / 2
        if nrm.dot(mid - cen) < 0:
            wf = [f[::-1] for f in wf]
        F += wf
        FM += [FM[0] if fmat is None else fmat(-1, -1)] * len(wf)
    return V, F, FM


PIECES = {}   # object name -> list of (V, F, FM-with-global-material)


def put(obname, V, F, FM, mats):
    PIECES.setdefault(obname, []).append((V, F, [mats[i] for i in FM]))


def flush(obname, origin=None, sharp=45):
    allm = []
    V, F, FMs = [], [], []
    for v, f, fm in PIECES.pop(obname):
        base = len(V)
        V += v
        F += [tuple(i + base for i in ff) for ff in f]
        for m in fm:
            if m not in allm:
                allm.append(m)
            FMs.append(allm.index(m))
    return mesh_object(obname, V, F, allm, FMs, origin=origin, sharp=sharp)


# ---- front: headlamps with amber outer corners, grille, bumper, plate
for side in (1, -1):
    V, F, FM = sheet((side * 0.70, 0.865), 0.215, 0.075, '+y', 0.012, nu=14, nv=4, p=5,
                     fmat=lambda i, j, s=side: 1 if (i >= 11 if s > 0 else 0 <= i < 3) else 0)
    put('lamps', V, F, FM, [WHITE, AMBER])
    V, F, FM = sheet((side * 0.70, 0.865), 0.235, 0.092, '+y', 0.006, nu=14, nv=4, p=5)
    put('trim', V, F, FM, [BLACK])
V, F, FM = sheet((0, 0.80), 0.42, 0.075, '+y', 0.006, nu=10, nv=3, p=8,
                 fmat=lambda i, j: 1 if j in (1,) and i >= 0 else 0)
put('trim', V, F, FM, [BLACK, CHROME])
V, F, FM = sheet((0, 0.43), 0.90, 0.135, '+y', 0.022, nu=16, nv=4, p=6)
put('trim', V, F, FM, [BLACK])
V, F, FM = sheet((0, 0.43), 0.26, 0.055, '+y', 0.03, nu=2, nv=1, p=20)
put('trim', V, F, FM, [PLATE])
for side in (1, -1):        # fog-lamp eyes in the bumper corners
    V, F, FM = sheet((side * 0.66, 0.40), 0.07, 0.03, '+y', 0.028, nu=6, nv=2, p=3)
    put('lamps', V, F, FM, [WHITE])

# ---- rear: tall corner tail lamps (red / amber / white), bumper, plate, handle, high stop lamp
for side in (1, -1):
    V, F, FM = sheet((side * 0.86, 1.02), 0.075, 0.30, '-y', 0.006, nu=3, nv=8, p=6,
                     fmat=lambda i, j: 2 if j in (0, 1) else 1 if j in (3,) else 0)
    put('lamps', V, F, FM, [RED, AMBER, WHITE])
V, F, FM = sheet((0, 0.42), 0.91, 0.13, '-y', 0.022, nu=16, nv=4, p=6)
put('trim', V, F, FM, [BLACK])
V, F, FM = sheet((0, 0.86), 0.26, 0.06, '-y', 0.008, nu=2, nv=1, p=20)
put('trim', V, F, FM, [PLATE])
V, F, FM = sheet((0, 0.98), 0.20, 0.018, '-y', 0.008, nu=4, nv=1, p=6)
put('trim', V, F, FM, [CHROME])
V, F, FM = sheet((0, 1.835), 0.28, 0.018, '-y', 0.006, nu=4, nv=1, p=8)
put('lamps', V, F, FM, [RED])
# tailgate shut line (a thin dark frame round the tailgate) on the rear face
for c, hw, hh in (((0, 1.885), 0.80, 0.006), ((0, 0.585), 0.80, 0.006),
                  ((0.765, 1.24), 0.006, 0.64), ((-0.765, 1.24), 0.006, 0.64)):
    V, F, FM = sheet(c, hw, hh, '-y', 0.002, nu=8 if hw > 0.1 else 1, nv=8 if hh > 0.1 else 1, p=30, wall=0)
    put('trim', V, F, FM, [BLACK])

# ---- sides: rubbing strips, side repeaters, sliding-door rail, door handles, wheel-arch flares
for side in (1, -1):
    look = '-x' if side > 0 else '+x'
    for y0, y1, obn in ((-1.17, -0.29, 'door'), (-0.29, 0.90, 'slide'), (0.90, 1.19, 'trim')):
        tgt = {'door': 'door_dside_f' if side > 0 else 'door_pside_f',
               'slide': 'slide_l' if side > 0 else 'slide_r', 'trim': 'trim'}[obn]
        V, F, FM = sheet(((y0 + y1) / 2, 0.64), (y1 - y0) / 2 - 0.01, 0.04, look, 0.012, nu=6, nv=2, p=12)
        put(tgt, V, F, FM, [BLACK])
    V, F, FM = sheet((-1.95, 0.64), 0.12, 0.04, look, 0.012, nu=4, nv=2, p=12)   # fender, ahead of the arch
    put('trim', V, F, FM, [BLACK])
    V, F, FM = sheet((2.27, 0.64), 0.12, 0.04, look, 0.012, nu=4, nv=2, p=12)
    put('trim', V, F, FM, [BLACK])
    V, F, FM = sheet((-1.40, 0.95), 0.035, 0.014, look, 0.006, nu=3, nv=1, p=3)
    put('lamps', V, F, FM, [AMBER])
    V, F, FM = sheet((1.60, 1.075), 0.62, 0.012, look, 0.006, nu=10, nv=1, p=20)   # sliding-door rail
    put('trim', V, F, FM, [BLACK])
    for yc, tgt in ((-0.55, 'door_dside_f' if side > 0 else 'door_pside_f'), (-0.12, 'slide_l' if side > 0 else 'slide_r')):
        V, F, FM = sheet((yc, 1.00), 0.075, 0.018, look, 0.008, nu=3, nv=1, p=6)
        put(tgt, V, F, FM, [BLACK])
    # arch flares: a dark lip round each arch
    for yc in (-WZ, WZ):
        V, F = [], []
        n = 22
        for k in range(n + 1):
            a = math.radians(-8 + 196 * k / n)
            dy, dz = -math.cos(a), math.sin(a)
            for r, dx in ((ARCH - 0.004, 0.004), (ARCH + 0.055, 0.0)):
                py, pz = yc + dy * r, WR + 0.02 + dz * r
                loc, nor = hit(Vector((side * 3, py, pz)), Vector((-side, 0, 0)))
                if loc is None:
                    loc = Vector((side * 0.97, py, pz))
                V.append(loc + Vector((side * (0.012 + dx), 0, 0)))
        F = grid_faces(n + 1, 2)
        if side < 0:
            F = [f[::-1] for f in F]
        put('trim', V, F, [0] * len(F), [BLACK])

# ---- mirrors on the doors (part of the door object)
for side in (1, -1):
    tgt = 'door_dside_f' if side > 0 else 'door_pside_f'
    base = S(-1.13, 4.15, side)
    arm = tube(base + Vector((-side * 0.01, 0, 0)), base + Vector((side * 0.10, -0.01, 0.06)), 0.018, 8)
    put(tgt, arm[0], arm[1], [0] * len(arm[1]), [BLACK])
    hc = base + Vector((side * 0.15, -0.01, 0.13))
    hv, hf = rbox(hc, 0.075, 0.05, 0.13, 0.04, 3)
    put(tgt, hv, hf, [0] * len(hf), [BLACK])
    gv, gf = box(hc + Vector((0, 0.051, 0)), (0.062, 0.002, 0.115))
    put(tgt, gv, gf, [0] * len(gf), [CHROME])

# ---- wipers (two dark blades at the base of the windscreen)
for xc, ln in ((0.60, 0.56), (-0.02, 0.54)):
    a = P0 + Vector((xc, 0, 0)) + nn * 0.012
    b = a + Vector((-ln, 0, 0)) + vv * 0.10
    v, f = tube(a, b, 0.008, 6)
    put('trim', v, f, [0] * len(f), [BLACK])

# ------------------------------------------------------------------------------------------------ interior
ZFL = 0.56   # cabin floor
pieces = [(box((0, 0.1, ZFL - 0.02), (0.92, 2.1, 0.02)), 0),                     # floor
          (box((0, 0.35, 1.935), (0.86, 1.70, 0.01)), 1)]                         # headliner
# dashboard under the windscreen
dash = []
for t in range(9):
    x = -0.90 + 1.80 * t / 8
    dash.append([(x, -1.86, 0.92), (x, -1.45, 0.98), (x, -1.38, 1.08), (x, -1.52, 1.16), (x, -1.88, 1.13)])
pieces.append(((([Vector(p) for r in dash for p in r]), grid_faces(9, 5, wrap=True)
                + [tuple(range(5))[::-1], tuple(range(40, 45))]), 0))
# instrument hood and centre console
pieces.append((rbox((0.45, -1.45, 1.17), 0.20, 0.08, 0.035, 0.05), 0))
pieces.append((rbox((0.0, -1.35, 0.75), 0.16, 0.18, 0.20, 0.05), 0))


def seat(xc, yc, hw, low=ZFL):
    """a seat: cushion on a base, a back leaning rearward and a head rest"""
    out = []
    out.append((rbox((xc, yc, low + 0.16), hw * 0.8, 0.20, 0.16, 0.05), 0))
    cush = [[(xc + px, yc + py, low + z) for px, py in rrect(hw, 0.25, 0.08, 3)] for z in (0.32, 0.42, 0.44)]
    out.append((loft_rings(cush), 1))
    back = []
    for t in (0.0, 0.5, 1.0):
        yy = yc + 0.24 + 0.12 * t
        zz = low + 0.40 + 0.58 * t
        back.append([(xc + px, yy + pz * 0.3, zz + 0.0) for px, pz in rrect(hw - 0.03 * t, 0.07, 0.05, 3)])
    # back as vertical-ish slab: rings stacked in z
    ring = rrect(hw, 0.065, 0.05, 3)
    back = [[(xc + px, yc + 0.27 + 0.13 * t + py, low + 0.42 + 0.56 * t) for px, py in ring] for t in (0, 0.5, 1)]
    out.append((loft_rings(back), 1))
    if hw < 0.4:
        out.append((rbox((xc, yc + 0.42, low + 1.07), 0.12, 0.05, 0.07, 0.04), 1))
    return out


pieces += seat(0.45, -0.80, 0.25)             # driver
pieces += seat(-0.45, -0.80, 0.25)            # front passenger
pieces += seat(0.0, 0.30, 0.82)               # second-row bench
pieces += seat(0.0, 1.35, 0.82)               # third-row bench
assemble('interior', pieces, [INTER, INTER], sharp=50)

# steering wheel: a ring leaning back, three spokes; origin on the hub
SW_C = Vector((0.45, -1.30, 1.24))
tilt = Matrix.Rotation(math.radians(-55), 3, 'X')     # the rim leans back toward the driver
wheel = []
for k in range(28):
    a = 2 * math.pi * k / 28
    ring = []
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.19 + 0.016 * math.cos(b)
        ring.append(SW_C + tilt @ Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a))))
    wheel.append(ring)
wv = [p for r in wheel for p in r]
wf = grid_faces(28, 6, wrap=True) + [(27 * 6 + j, 27 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
sw_pieces = [((wv, wf), 0), (tube(SW_C + tilt @ Vector((0, 0.03, 0)), SW_C + tilt @ Vector((0, -0.03, 0)), 0.06, 14), 0),
             (tube(SW_C + tilt @ Vector((0, 0.08, 0)), SW_C + tilt @ Vector((0, 0.35, 0)), 0.03, 8), 0)]
for a in (0, 180, 270):
    ra = math.radians(a)
    sw_pieces.append((tube(SW_C, SW_C + tilt @ Vector((0.18 * math.cos(ra), 0, 0.18 * math.sin(ra))), 0.012, 6), 0))
assemble('steeringw', sw_pieces, [INTER], origin=SW_C, sharp=60, fix=False)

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
    centre = Vector((side * TRACK, yc, WR))
    h = WW / 2
    pieces = []
    tyre = [(-h + 0.01, 0.222), (-h - 0.004, 0.255), (-h - 0.006, 0.31), (-h + 0.002, 0.355), (-h + 0.02, 0.376),
            (-0.05, WR), (-0.03, WR - 0.006), (-0.015, WR), (0.015, WR), (0.03, WR - 0.006), (0.05, WR),
            (h - 0.02, 0.376), (h - 0.002, 0.355), (h + 0.006, 0.31), (h + 0.004, 0.255), (h - 0.01, 0.222)]
    tyre = tyre[::-1]       # outer side first, so the faces point out
    pieces.append((revolve(tyre, 40, side), 0))
    # steel wheel: lip, dish with a raised ring, hub cap
    face = [(h - 0.008, 0.222), (h - 0.018, 0.212), (h - 0.03, 0.205), (h - 0.034, 0.17), (h - 0.026, 0.15),
            (h - 0.030, 0.12), (h - 0.045, 0.10)]
    pieces.append((revolve(face[::-1], 40, side), 1))
    cap = [(h - 0.045, 0.10), (h - 0.03, 0.092), (h - 0.018, 0.07), (h - 0.012, 0.035), (h - 0.01, 0.0)]
    pieces.append((revolve(cap[::-1], 24, side), 2))
    # the inner side: a dark disc closing the wheel
    pieces.append((revolve([(-h + 0.01, 0.222), (-h + 0.03, 0.0)], 24, side), 3))
    # eight cooling slots in the dish
    for k in range(8):
        a = 2 * math.pi * (k + 0.5) / 8
        V, F = [], []
        for r, da in ((0.162, 0.13), (0.162, -0.13), (0.128, -0.16), (0.128, 0.16)):
            aa = a + da
            V.append(Vector((side * (h - 0.026), r * math.cos(aa), r * math.sin(aa))))
        F = [(0, 1, 2, 3) if side > 0 else (3, 2, 1, 0)]
        pieces.append(((V, F), 3))
    V, F, FM = [], [], []
    for (v, f), mi in pieces:
        b = len(V)
        V += [p + centre for p in v]
        F += [tuple(i + b for i in ff) for ff in f]
        FM += [mi] * len(f)
    ob = mesh_object(name, V, F, [TYRE, RIM, CHROME, BLACK], FM, origin=centre, sharp=50)
    # make every face point away from the axle centre plane / outward
    return ob


for nm, yc, side in (('wheel_lf', -WZ, 1), ('wheel_rf', -WZ, -1), ('wheel_lr', WZ, 1), ('wheel_rr', WZ, -1)):
    build_wheel(nm, yc, side)

# ------------------------------------------------------------------------------------------------ flush the sheets
door_origin = {nm: doors[nm].location.copy() for nm in doors}
for nm in list(PIECES):
    if nm in doors:
        # add the pieces into the existing door mesh
        o = door_origin[nm]
        extra = flush(nm + '_tmp')  if False else None
        allp = PIECES.pop(nm)
        me = doors[nm].data
        bm = bmesh.new(); bm.from_mesh(me)
        for V, F, fm in allp:
            vs = [bm.verts.new(Vector(p) - o) for p in V]
            for f, m in zip(F, fm):
                try:
                    face = bm.faces.new([vs[i] for i in f])
                except ValueError:
                    continue
                if m not in list(me.materials):
                    me.materials.append(m)
                face.material_index = list(me.materials).index(m)
                face.smooth = True
        bm.to_mesh(me); bm.free()
        me.set_sharp_from_angle(angle=math.radians(50))
    else:
        flush(nm)

# ------------------------------------------------------------------------------------------------ check, save, export
for ob in scene.objects:
    if ob.type == 'MESH':
        ob.data.update()
bpy.context.view_layer.update()
tris = 0
for ob in scene.objects:
    if ob.type == 'MESH':
        tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
mins = [min(min((ob.matrix_world @ v.co)[i] for v in ob.data.vertices) for ob in scene.objects if ob.type == 'MESH')
        for i in range(3)]
maxs = [max(max((ob.matrix_world @ v.co)[i] for v in ob.data.vertices) for ob in scene.objects if ob.type == 'MESH')
        for i in range(3)]
print(f'VAN STATS tris={tris} size={maxs[0]-mins[0]:.3f}x{maxs[1]-mins[1]:.3f}x{maxs[2]-mins[2]:.3f} '
      f'min={[round(m, 3) for m in mins]} objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('VAN OK ->', OUT)
