# A generic mid-size five-door SUV (no brand): tall body, upright tailgate, black wheel-arch cladding, roof rails,
# high ground clearance. A traffic car for the SEOUL browser game, in the house style of car.py (one lofted body
# surface S(y, s) from cross-sections, wheel arches cut with booleans, doors / glass extracted from the surface).
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/suv.py -- \
#       src/public/models/cars/suv.glb tools/blender/suv.blend
#
# Size: 4.75 m long, 1.91 m wide (body, without mirrors), 1.75 m tall (over the roof rails).
# Wheels: radius 0.40, width 0.235, centres at X = +-0.84, Y = -+1.45 (front is -Y), Z = 0.40.
# Objects: body, glass, cabin_liner, interior, lamps, trim, roof_rails, door_dside_f / door_pside_f (panel, window,
# mirror; origin on the front hinge), steeringw (origin on its hub, driver on +X), wheel_lf / rf / lr / rr.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/suv.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

HL = 2.375                   # half length
WZ = 1.45                    # axle |y|
YF, YR = -WZ, WZ
WR = 0.40                    # wheel radius
WW = 0.235                   # tyre width
TRK = 0.84                   # wheel centre |x|
ARCH = 0.46                  # wheel-arch opening radius
AZ = WR + 0.02               # arch centre height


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


def paint():    return mat('paint', 0x8a8d91, 0.3, 0.35, cull=True)
def black():    return mat('trim_black', 0x161718, 0.6)
def glass():    return mat('glass', 0x1d2832, 0.05, alpha=0.4)
def chrome():   return mat('chrome', 0xc9ccd1, 0.15, 1.0)
def lamp():     return mat('lamp_white', 0xeef2f8, 0.15)
def tail():     return mat('lamp_red', 0xb0100c, 0.2)
def amber():    return mat('lamp_amber', 0xe08a10, 0.2)
def tyre():     return mat('tyre', 0x161616, 0.9)
def rim():      return mat('rim', 0xa4a8ae, 0.3, 1.0)
def inter():    return mat('interior', 0x262422, 0.8)
def plate():    return mat('plate', 0xf2f2ee, 0.5)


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


def mesh_object(name, verts, faces, mats, face_mats=None, origin=None, sharp=None, recalc=False):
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
    if recalc:
        bm = bmesh.new(); bm.from_mesh(me)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(me); bm.free()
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
    """pieces: ((verts, faces), material index); each piece closed, normals made outward"""
    V, F, FM = [], [], []
    for (verts, faces), mi in pieces:
        base = len(V)
        V.extend(Vector(v) for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))
    return mesh_object(name, V, F, mats, FM, origin=origin, sharp=sharp, recalc=True)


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


def rounded_rect(cx, cy, cz, hw, hh, axis, n=4, r=0.3):
    """a rounded rectangle ring; axis 'y': in the XZ plane, 'x': YZ plane, 'z': XY plane"""
    pts = []
    rr = min(hw, hh) * r
    corners = [(hw - rr, hh - rr, 0), (-hw + rr, hh - rr, 90), (-hw + rr, -hh + rr, 180), (hw - rr, -hh + rr, 270)]
    for ux, uz, a0 in corners:
        for k in range(n):
            a = math.radians(a0 + 90 * k / (n - 1))
            u, w = ux + rr * math.cos(a), uz + rr * math.sin(a)
            pts.append((cx + u, cy, cz + w) if axis == 'y' else (cx, cy + u, cz + w) if axis == 'x' else (cx + u, cy + w, cz))
    return pts


def slab(cx, cz, hw, hh, y0, y1, r=0.3, n=3):
    """a rounded-rectangle plate facing along Y, from y0 to y1"""
    return loft_rings([rounded_rect(cx, y0, cz, hw, hh, 'y', n, r), rounded_rect(cx, y1, cz, hw, hh, 'y', n, r)])


def revolve(profile, segs, side):
    """profile: (w, r) points; w along the axle (+ = outward), r radius. verts / faces around +-X"""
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


# ------------------------------------------------------------------------------------------------ the body surface
# keys along the car, nose (-2.375) to tail (+2.375)
fW = curve([(-HL, 0.80), (-2.362, 0.865), (-2.33, 0.898), (-2.22, 0.918), (-1.6, 0.932), (-1.0, 0.935),
            (0.5, 0.936), (1.6, 0.935), (2.2, 0.922), (2.32, 0.90), (2.36, 0.87), (HL, 0.81)])   # half width
fF = curve([(-HL, 0.40), (-2.32, 0.35), (-2.05, 0.28), (-1.7, 0.25), (1.7, 0.25), (2.1, 0.31),
            (2.32, 0.39), (HL, 0.44)])                                                       # floor
fS = curve([(-HL, 0.60), (-2.3, 0.62), (2.3, 0.63), (HL, 0.62)])                             # widest point
fD = curve([(-HL, 0.90), (-2.36, 0.935), (-2.3, 0.958), (-1.6, 0.99), (-0.95, 1.0), (0.5, 1.02),
            (1.8, 1.05), (2.25, 1.06), (2.34, 1.045), (HL, 1.0)])                             # belt / fender crest
fC = curve([(-HL, 0.94), (-2.362, 0.99), (-2.32, 1.012), (-2.0, 1.03), (-1.5, 1.05), (-0.97, 1.075),
            (-0.6, 1.36), (-0.3, 1.595), (-0.15, 1.665), (0.2, 1.70), (1.2, 1.695), (1.9, 1.67),
            (2.03, 1.635), (2.10, 1.57), (2.27, 1.16), (2.33, 1.115), (2.362, 1.09), (HL, 1.05)])  # centre top
fCab = curve([(-1.03, 0.0), (-0.93, 1.0), (2.22, 1.0), (2.36, 0.0)])                        # 1 under the glasshouse
fGR = curve([(-1.0, 0.80), (-0.6, 0.765), (-0.2, 0.728), (1.0, 0.715), (1.9, 0.70), (2.3, 0.66)])  # roof edge


def arch_dist(y, z):
    yc = YF if y < 0 else YR
    return math.hypot(y - yc, z - AZ)


def flare(y, z, s):
    """the black arch cladding stands proud of the body"""
    if s < 1.0 or s > 5.6:
        return 0.0
    return 0.022 * (1 - smooth(ARCH + 0.07, ARCH + 0.11, arch_dist(y, z))) * (1 - smooth(5.1, 5.6, s))


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.84, zF)
    C = (W * 0.985, zF + (zS - zF) * 0.42)
    D = (W, zS)
    E = (W * 0.99, zS + (zD - zS) * 0.62)
    F = (W * 0.955, zD)
    Kd = (W * 0.74, zD + (zC - zD) * 0.6)
    Kc = (W * 0.905, zD + 0.02)
    K = (Kd[0] + (Kc[0] - Kd[0]) * c, Kd[1] + (Kc[1] - Kd[1]) * c)
    Ld = (W * 0.38, zC - 0.003)
    Lc = (min(fGR(y), K[0] - 0.04), max(K[1] + 0.02, zC - 0.045))
    L = (Ld[0] + (Lc[0] - Ld[0]) * c, Ld[1] + (Lc[1] - Ld[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
SEG_S = [[0.0, 0.5], [1.0, 1.5], [2.0, 2.35, 2.7], [3.0, 3.35, 3.7], [4.0, 4.35, 4.7], [5.0, 5.4, 5.75],
         [6.0, 6.06, 6.27, 6.5, 6.73, 6.94], [7.0, 7.06, 7.3, 7.55, 7.8]]
S_VALUES = [s for seg in SEG_S for s in seg] + [8.0]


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
    x += flare(y, z, s)
    return Vector((x * side, y, z))


def normal(y, s, side=1):
    e = 1e-3
    du = S(y + e, s, side) - S(y - e, s, side)
    dv = S(y, min(s + e, NSEG), side) - S(y, max(s - e, 0), side)
    n = du.cross(dv)
    c = S(y, s, side)
    out = Vector((c.x, 0, c.z - 0.8))
    if n.dot(out) < 0:
        n = -n
    return n.normalized() if n.length > 1e-9 else out.normalized()


# boundaries of the parts lie exactly on stations, so their edges are straight shut lines
Y_DOOR0, Y_DOOR1 = -0.93, 0.03            # front door
Y_RDOOR = (0.952, 0.966)                  # rear door's rear shut line
WS = (-0.97, -0.22)                       # windscreen
RG = (2.07, 2.25)                         # tailgate glass
WIN_F, WIN_R, WIN_Q = (-0.86, -0.01), (0.09, 0.93), (1.07, 1.75)
KEYS = [Y_DOOR0, Y_DOOR1, *Y_RDOOR, *WS, *RG, *WIN_F, *WIN_R, *WIN_Q, 1.78]

NST = 92
base = []
for j in range(NST + 1):
    t = j / NST
    f = 0.55 * t + 0.45 * (0.5 - 0.5 * math.cos(math.pi * t))
    base.append(-HL + 2 * HL * f)
STATIONS = sorted(set([y for y in base if all(abs(y - k) > 0.012 for k in KEYS)] + KEYS))

P_CHASSIS, P_DOOR_D, P_DOOR_P, P_GLASS, P_WIN_D, P_WIN_P = range(6)


def classify(y, s, x):
    side = 1 if x >= 0 else -1
    if Y_DOOR0 < y < Y_DOOR1 and 1.5 < s < 6.0:
        return P_DOOR_D if side > 0 else P_DOOR_P
    if s > 7.06 and (WS[0] < y < WS[1] or RG[0] < y < RG[1]):
        return P_GLASS
    if 6.06 < s < 6.94:
        if WIN_F[0] < y < WIN_F[1]:
            return P_WIN_D if side > 0 else P_WIN_P
        if WIN_R[0] < y < WIN_R[1] or WIN_Q[0] < y < WIN_Q[1]:
            return P_GLASS
    return P_CHASSIS


M_PAINT, M_BLACK = 0, 1


def surface_material(y, s, z):
    if s < 1.9:
        return M_BLACK                                   # underside and sill cladding
    if (y < -2.2 or y > 2.25) and s < 2.4:
        return M_BLACK                                   # lower bumpers
    if 6.0 <= s < 7.0 and WS[0] < y < 1.78:
        return M_BLACK                                   # window frames, B / C pillars
    if 7.0 <= s < 7.06 and WS[0] < y < RG[1]:
        return M_BLACK                                   # drip rail round the roof glass
    if Y_RDOOR[0] < y < Y_RDOOR[1] and 1.5 < s < 6.0:
        return M_BLACK                                   # rear door shut line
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
            sa, sb = order[k][0], order[k2][0]
            s = (sa + sb) / 2
            cx = sum(verts[i].x for i in q) / 4
            cz = sum(verts[i].z for i in q) / 4
            parts.append(classify(y, s, cx))
            fm.append(surface_material(y, s, cz))
    for a in (0, len(STATIONS) - 1):                     # flat nose and tail faces
        c = len(verts)
        verts.append(sum((verts[a * full + k] for k in range(full)), Vector()) / full)
        for k in range(full):
            faces.append((c, a * full + (k + 1) % full, a * full + k))
            parts.append(P_CHASSIS)
            fm.append(M_PAINT)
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
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=40, radius1=ARCH, radius2=ARCH, depth=0.9)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (0.62 + 0.45), yc, AZ))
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
    if mats is not None:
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
    return link(ob)


def patch(name, y0, y1, s0, s1, off, mats, ny=8, ns=4, side=1):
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
    return mesh_object(name, verts, faces, mats)


def join(objs, name, origin):
    """merge objs into one new mesh object called name, its origin at origin (no rotation / scale)"""
    o = Vector(origin)
    bm = bmesh.new()
    mats = []
    for ob in objs:
        me = ob.data.copy()
        me.transform(Matrix.Translation(ob.location - o))
        remap = []
        for m in me.materials:
            if m not in mats:
                mats.append(m)
            remap.append(mats.index(m))
        for p in me.polygons:
            p.material_index = remap[p.material_index] if remap else 0
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        old = ob.data
        bpy.data.objects.remove(ob)
        if old.users == 0:
            bpy.data.meshes.remove(old)
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for m in mats:
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    ob.location = o
    return link(ob)


# ------------------------------------------------------------------------------------------------ wheels

def build_wheel(name, yc, side):
    centre = Vector((side * TRK, yc, WR))
    V, F, FM = [], [], []

    def add(verts, faces, mi):
        base = len(V)
        V.extend(v + centre for v in verts)
        F.extend(tuple(i + base for i in f) for f in faces)
        FM.extend([mi] * len(faces))

    h = WW / 2
    prof = [(-h + 0.018, 0.252), (-h, 0.29), (-h + 0.002, 0.345), (-h + 0.02, 0.388), (-h + 0.05, WR),
            (-0.03, WR), (-0.026, WR - 0.006), (-0.014, WR - 0.006), (-0.01, WR),
            (0.01, WR), (0.014, WR - 0.006), (0.026, WR - 0.006), (0.03, WR),
            (h - 0.05, WR), (h - 0.02, 0.388), (h - 0.002, 0.345), (h, 0.29), (h - 0.018, 0.252)]
    add(*revolve(prof, 36, side), 0)
    # rim lip, barrel, dish
    add(*revolve([(h - 0.018, 0.252), (h - 0.012, 0.246), (h - 0.022, 0.236), (-h + 0.03, 0.236),
                  (-h + 0.018, 0.252)], 36, side), 1)
    add(*revolve([(h - 0.022, 0.236), (h - 0.045, 0.215)], 36, side), 1)
    # dark disc behind the spokes (hides the inside of the hub)
    add(*revolve([(-0.03, 0.236), (-0.03, 0.06)], 36, side), 2)
    # hub and centre cap
    add(*revolve([(-0.03, 0.06), (h - 0.06, 0.07), (h - 0.04, 0.066), (h - 0.033, 0.045), (h - 0.03, 0.004)],
                 18, side), 1)
    # six split spokes
    for k in range(6):
        a = 2 * math.pi * k / 6
        for twin in (-1, 1):
            aa = a + twin * 0.07
            pts = []
            for r, w, wd, dp in ((0.065, h - 0.045, 0.018, 0.03), (0.218, h - 0.048, 0.013, 0.024)):
                c, s_ = math.cos(aa + twin * 0.10 * (r - 0.065) / 0.15), math.sin(aa + twin * 0.10 * (r - 0.065) / 0.15)
                tang, rad = Vector((0, -s_, c)), Vector((0, c, s_))
                p = rad * r
                for sw, st in ((1, 1), (1, -1), (-1, -1), (-1, 1)):
                    pts.append(Vector((side * (w + sw * dp / 2), 0, 0)) + p + tang * wd * st)
            faces = grid_faces(2, 4, wrap=True) + [(0, 1, 2, 3)[::-1], (4, 5, 6, 7)]
            add(pts, faces, 1)
    return mesh_object(name, V, F, [tyre(), rim(), black()], FM, origin=centre, sharp=50)


# ------------------------------------------------------------------------------------------------ build

body = build_body()
cut_arches(body)

NOT_GLASS = lambda f, L: f[L] == P_CHASSIS or f[L] in (P_DOOR_D, P_DOOR_P)
PART = lambda want: (lambda f, L: f[L] == want)
chassis = extract(body, lambda f, L: f[L] not in (P_GLASS, P_WIN_D, P_WIN_P), 'body_shell')
# under the doors the shell is black, so the door gaps read as shut lines
bm = bmesh.new(); bm.from_mesh(chassis.data)
L = bm.faces.layers.int.get('part')
for f in bm.faces:
    if f[L] in (P_DOOR_D, P_DOOR_P):
        f.material_index = M_BLACK
bm.to_mesh(chassis.data); bm.free()

hinge = {1: S(Y_DOOR0, 4.0, 1), -1: S(Y_DOOR0, 4.0, -1)}
door_panel = {1: extract(body, PART(P_DOOR_D), 'door_panel_d', origin=hinge[1], offset=0.003, shrink=0.004),
              -1: extract(body, PART(P_DOOR_P), 'door_panel_p', origin=hinge[-1], offset=0.003, shrink=0.004)}
door_glass = {1: extract(body, PART(P_WIN_D), 'win_d', offset=0.0015, mats=[glass()]),
              -1: extract(body, PART(P_WIN_P), 'win_p', offset=0.0015, mats=[glass()])}
glass_ob = extract(body, PART(P_GLASS), 'glass', offset=0.0015, mats=[glass()])
bpy.data.objects.remove(body)
chassis.name = 'body'

# ---- cabin liner: a coarse dark inner skin below the windows and under the roof (the paint is one-sided)
lv, lf = [], []
ys = [-0.95 + 3.28 * i / 20 for i in range(21)]
lo = [6.0, 5.0, 4.0, 3.0, 2.0, 1.0, 0.0]
order = [(s, 1) for s in lo] + [(s, -1) for s in reversed(lo[:-1])]
n = len(order)
for y in ys:
    for s, side in order:
        lv.append(S(y, s, side) - normal(y, s, side) * 0.03)
for a in range(len(ys) - 1):
    for k in range(n - 1):
        lf.append((a * n + k, a * n + k + 1, (a + 1) * n + k + 1, (a + 1) * n + k))
base_i = len(lv)
ys2 = [-0.2 + 2.24 * i / 10 for i in range(11)]
hi = [7.06, 7.4, 7.7, 8.0]
order2 = [(s, 1) for s in hi] + [(s, -1) for s in reversed(hi[:-1])]
n2 = len(order2)
for y in ys2:
    for s, side in order2:
        lv.append(S(y, s, side) - normal(y, s, side) * 0.03)
for a in range(len(ys2) - 1):
    for k in range(n2 - 1):
        lf.append(tuple(base_i + i for i in (a * n2 + k, a * n2 + k + 1, (a + 1) * n2 + k + 1, (a + 1) * n2 + k)))
# every face looks inward (toward the cabin's middle)
mid = Vector((0, 0, 1.0))
for i, f in enumerate(lf):
    p = [Vector(lv[j]) for j in f]
    nrm = (p[1] - p[0]).cross(p[3] - p[0])
    c = sum(p, Vector()) / 4
    if nrm.dot(Vector((-c.x, 0, 1.0 - c.z))) < 0:
        lf[i] = f[::-1]
mesh_object('cabin_liner', lv, lf, [inter()])

# ---- front end: grille, lamps, intake, skid plate, plate (on the flat nose at y = -HL)
yn = -HL
pieces = [(slab(0, 0.69, 0.48, 0.14, yn - 0.012, yn + 0.01, r=0.35), 0),           # grille
          (slab(0, 0.69, 0.51, 0.16, yn - 0.006, yn + 0.01, r=0.35), 1)]           # grille surround
for z in (0.60, 0.655, 0.71, 0.765):
    pieces.append((box((0, yn - 0.016, z), (0.45, 0.006, 0.008)), 1))                # grille bars
pieces += [(slab(0, 0.455, 0.60, 0.055, yn - 0.010, yn + 0.01, r=0.5), 0),          # lower intake
           (slab(0, 0.39, 0.36, 0.022, yn - 0.012, yn + 0.01, r=0.5), 1),            # skid plate
           (slab(0, 0.50, 0.26, 0.055, yn - 0.022, yn - 0.008, r=0.15, n=2), 2)]      # number plate
for sx in (1, -1):
    pieces += [(slab(sx * 0.64, 0.855, 0.125, 0.042, yn - 0.012, yn + 0.01, r=0.5), 3),   # headlight
               (slab(sx * 0.64, 0.855, 0.14, 0.052, yn - 0.006, yn + 0.01, r=0.5), 0),  # its black housing
               (slab(sx * 0.65, 0.792, 0.10, 0.011, yn - 0.012, yn + 0.01, r=0.5), 4),   # indicator
               (slab(sx * 0.70, 0.45, 0.05, 0.022, yn - 0.014, yn + 0.01, r=0.5), 3)]    # fog lamp
# ---- tail: lamps, plate, reflectors, lower bumper (on the flat tail at y = +HL)
yt = HL
for sx in (1, -1):
    pieces += [(slab(sx * 0.66, 0.955, 0.14, 0.045, yt - 0.01, yt + 0.012, r=0.5), 5),  # tail lamp
               (slab(sx * 0.74, 0.885, 0.06, 0.02, yt - 0.01, yt + 0.012, r=0.5), 4),   # indicator
               (slab(sx * 0.57, 0.885, 0.04, 0.02, yt - 0.01, yt + 0.012, r=0.5), 3),   # reversing
               (slab(sx * 0.70, 0.52, 0.07, 0.012, yt - 0.01, yt + 0.014, r=0.5), 5)]   # reflector
pieces += [(slab(0, 0.955, 0.48, 0.012, yt - 0.01, yt + 0.008, r=0.5), 1),           # chrome strip
           (slab(0, 0.76, 0.26, 0.055, yt + 0.006, yt + 0.02, r=0.15, n=2), 2),       # number plate
           (slab(0, 0.76, 0.30, 0.075, yt - 0.01, yt + 0.008, r=0.3), 0),             # plate recess
           (slab(0, 0.47, 0.62, 0.035, yt - 0.01, yt + 0.012, r=0.5), 0),             # lower bumper
           (slab(0, 1.635, 0.62, 0.025, 2.0, 2.1, r=0.5), 6)]                         # roof spoiler
lamps = assemble('lamps', pieces, [black(), chrome(), plate(), lamp(), amber(), tail(), paint()], sharp=40)

# wrap-around lamp patches on the corners
wrap = []
for side in (1, -1):
    wrap.append(patch('hl_wrap', -2.368, -2.27, 4.5, 4.95, 0.004, [lamp()], ny=6, ns=3, side=side))
    wrap.append(patch('tl_wrap', 2.27, 2.368, 4.3, 4.95, 0.004, [tail()], ny=6, ns=3, side=side))

# ---- black wheel-arch cladding: a flared band round each arch with a lip rolled into the well
def s_at(y, z, lo_=1.0, hi_=5.4):
    for _ in range(28):
        m = (lo_ + hi_) / 2
        if section(y, m)[1] < z:
            lo_ = m
        else:
            hi_ = m
    return (lo_ + hi_) / 2


cv, cf = [], []
NA = 28
for yc in (YF, YR):
    for side in (1, -1):
        b0 = len(cv)
        for i in range(NA + 1):
            th = math.radians(-22 + 224 * i / NA)
            row = []
            for r, off in ((ARCH + 0.004, -0.04), (ARCH + 0.004, 0.016), (ARCH + 0.068, 0.013), (ARCH + 0.088, 0.0)):
                y = yc - r * math.cos(th)
                z = AZ + r * math.sin(th)
                sv = s_at(y, z)
                p = S(y, sv, side)
                p.z = max(p.z, z) if sv <= 1.0001 else p.z
                row.append(p + normal(y, sv, side) * off)
            cv.extend(row)
        for i in range(NA):
            for k in range(3):
                q = (b0 + i * 4 + k, b0 + i * 4 + k + 1, b0 + (i + 1) * 4 + k + 1, b0 + (i + 1) * 4 + k)
                a_, b_, d_ = cv[q[0]], cv[q[1]], cv[q[3]]
                if (b_ - a_).cross(d_ - a_).x * side < 0:
                    q = q[::-1]
                cf.append(q)
mesh_object('arch_cladding', cv, cf, [black()], sharp=60)

# ---- side trim: rear door handles, rubbing strips
pieces = []
for side in (1, -1):
    p = S(0.80, 5.0, side)
    pieces.append((box(p + Vector((side * 0.008, 0, -0.04)), (0.012, 0.08, 0.014)), 0))
trim = assemble('trim', pieces, [black()])

# ---- roof rails
def roof_z(y, x):
    lo_, hi_ = 7.0, 8.0
    for _ in range(30):
        m = (lo_ + hi_) / 2
        if section(y, m)[0] > x:
            lo_ = m
        else:
            hi_ = m
    return section(y, (lo_ + hi_) / 2)[1]


pieces = []
for side in (1, -1):
    xr = 0.60
    ys_r = [-0.12 + 2.0 * i / 16 for i in range(17)]
    rings = []
    for y in ys_r:
        lift = 0.035 + 0.012 * math.sin(math.pi * (y + 0.12) / 2.0)
        rings.append(rounded_rect(side * xr, 0, roof_z(y, xr) + lift, 0.016, 0.016, 'z', n=2, r=0.5))
    # turn each ring into the plane across the rail (x, z), at its y
    rr = []
    for y, ring in zip(ys_r, rings):
        cz = roof_z(y, xr) + 0.035 + 0.012 * math.sin(math.pi * (y + 0.12) / 2.0)
        rr.append([(px, y, cz + (py - 0)) for px, py, pz in ring])
    pieces.append((loft_rings(rr), 0))
    for y in (-0.08, 0.9, 1.84):
        z0 = roof_z(y, xr)
        pieces.append((box((side * xr, y, z0 + 0.02), (0.018, 0.045, 0.024)), 0))
rails = assemble('roof_rails', pieces, [black()], sharp=50)

# ---- mirrors (go with the doors)
mirrors = {}
for side in (1, -1):
    k = S(-0.80, 6.0, side)
    pieces = [(ellipsoid(k + Vector((side * 0.13, 0.0, 0.10)), (0.095, 0.055, 0.065)), 0),
              (box(k + Vector((side * 0.045, 0.0, 0.06)), (0.05, 0.03, 0.025)), 1),
              (box(k + Vector((side * 0.13, 0.05, 0.10)), (0.075, 0.006, 0.045)), 2),
              (box(k + Vector((side * 0.17, -0.035, 0.05)), (0.04, 0.012, 0.008)), 3)]
    mirrors[side] = assemble('mirror', pieces, [paint(), black(), chrome(), amber()], sharp=60)
# front door handles
handles = {}
for side in (1, -1):
    p = S(-0.18, 5.0, side)
    handles[side] = assemble('handle', [(box(p + Vector((side * 0.008, 0, -0.04)), (0.012, 0.08, 0.014)), 0)],
                             [black()])

for side, nm in ((1, 'door_dside_f'), (-1, 'door_pside_f')):
    join([door_panel[side], door_glass[side], mirrors[side], handles[side]], nm, hinge[side])

# ---- interior: floor, seats, rear bench, dash, console
pieces = [(box((0, 0.35, 0.32), (0.80, 1.25, 0.03)), 0),
          (box((0, -0.25, 0.42), (0.10, 0.45, 0.10)), 0)]                  # centre console
for xc in (0.40, -0.40):
    cushion = [rounded_rect(xc, -0.12, z, 0.24, 0.26, 'z', r=0.4) for z in (0.35, 0.56, 0.62)]
    pieces.append((loft_rings(cushion), 1))
    back = [rounded_rect(xc, 0.18 + 0.12 * t, 0.60 + 0.62 * t, 0.24 - 0.05 * t * t, 0.07, 'z', r=0.6)
            for t in (0.0, 0.4, 0.8, 1.0)]
    pieces.append((loft_rings(back), 1))
bench = [rounded_rect(0, 0.82, z, 0.72, 0.26, 'z', r=0.3) for z in (0.35, 0.60, 0.66)]
pieces.append((loft_rings(bench), 1))
bback = [rounded_rect(0, 1.10 + 0.10 * t, 0.64 + 0.56 * t, 0.72, 0.07, 'z', r=0.5) for t in (0.0, 0.5, 1.0)]
pieces.append((loft_rings(bback), 1))
dash = []
for t in range(7):
    x = -0.84 + 1.68 * t / 6
    dash.append([(x, -0.92, 0.80), (x, -0.62, 0.84), (x, -0.56, 0.96), (x, -0.70, 1.06), (x, -0.98, 1.06)])
dv = [Vector(p) for r in dash for p in r]
df = grid_faces(7, 5, wrap=True) + [tuple(range(5))[::-1], tuple(range(30, 35))]
pieces.append(((dv, df), 0))
interior = assemble('interior', pieces, [inter(), inter()], sharp=60)

# steering wheel: driver on +X, origin on the hub
c = Vector((0.40, -0.56, 1.00))
tilt = math.radians(25)
ring = []
for k in range(24):
    a = 2 * math.pi * k / 24
    rr_ = []
    for j in range(6):
        b = 2 * math.pi * j / 6
        r = 0.18 + 0.016 * math.cos(b)
        p = Vector((r * math.cos(a), 0.016 * math.sin(b), r * math.sin(a)))
        p = Vector((p.x, p.y * math.cos(tilt) - p.z * math.sin(tilt), p.y * math.sin(tilt) + p.z * math.cos(tilt)))
        rr_.append(c + p)
    ring.append(rr_)
wv = [p for r in ring for p in r]
wf = grid_faces(24, 6, wrap=True) + [(23 * 6 + j, 23 * 6 + (j + 1) % 6, (j + 1) % 6, j) for j in range(6)]
hub = tube(c + Vector((0, 0.07, -0.03)), c, 0.055, 12)
spokes = []
for a in (0, math.pi, -math.pi / 2):
    d = Vector((math.cos(a), 0, math.sin(a)))
    d = Vector((d.x, -d.z * math.sin(tilt), d.z * math.cos(tilt)))
    spokes.append((tube(c + d * 0.05, c + d * 0.17, 0.013, 6), 0))
assemble('steeringw', [((wv, wf), 0), (hub, 0)] + spokes, [inter()], origin=c, sharp=70)

# ---- wheels
for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, side)

# ---- tidy
for ob in scene.objects:
    if ob.type == 'MESH' and ob.name in ('body', 'door_dside_f', 'door_pside_f'):
        ob.data.set_sharp_from_angle(angle=math.radians(52))
for ob in [o for o in scene.objects if o.name in ('glass',) or o.name.startswith(('hl_wrap', 'tl_wrap'))]:
    ob.data.set_sharp_from_angle(angle=math.radians(60))

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH' and not ob.hide_render:
        tris += sum(len(p.vertices) - 2 for p in ob.evaluated_get(dg).data.polygons)
mn = Vector((1e9,) * 3); mx = Vector((-1e9,) * 3)
for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    for v in ob.data.vertices:
        w = ob.matrix_world @ v.co
        mn = Vector(map(min, mn, w)); mx = Vector(map(max, mx, w))
print(f'SUV STATS tris={tris} min={tuple(round(a, 3) for a in mn)} max={tuple(round(a, 3) for a in mx)} '
      f'objects={len(scene.objects)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('SUV OK ->', OUT)
