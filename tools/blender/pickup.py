# An original double-cab pickup truck for the SEOUL traffic (four doors, open cargo bed with a tailgate, big
# grille, chunky bumpers, side steps, black wheel-arch flares), built in Blender from code.
#   * metres, 1:1 — 5.30 m long, 1.96 m wide, 1.82 m tall, 3.50 m wheelbase, 0.84 m x 0.26 m wheels
#   * front toward -Y, up +Z (the glTF export turns it to +z forward / +y up, as the game expects); the driver
#     sits on +X
#   * named parts: body (cab shell), bed, door_dside_f / door_pside_f (with their glass, mirror and handle; origin
#     on the front hinge line), steeringw (origin on its hub), wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on
#     each axle), details (lamps, grille, bumpers, steps, flares, tailgate), interior
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup -P tools/blender/pickup.py -- \
#       src/public/models/cars/pickup.glb tools/blender/pickup.blend
#
# Same approach as car.py: the cab is one lofted surface S(y, s) — at each station y a half cross-section runs
# from the middle of the floor (s=0) round the side to the middle of the roof (s=8) through nine control points
# driven along the truck by key curves; faces are sorted into parts / materials by (y, s) (doors, glass, window
# frames, shut lines), the wheel arches are cut with booleans. The bed is a second loft whose section is a U
# (outer side wall continuing the cab's section, rail, inner wall, floor).
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/pickup.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.unit_settings.system = 'METRIC'
scene.unit_settings.scale_length = 1.0

WZ = 1.75                    # half wheelbase: front axle y=-WZ, rear y=+WZ
YF, YR = -WZ, WZ
TRACK = 0.86                 # wheel centre x
WR = 0.42                    # wheel radius
WW = 0.26                    # tyre width
ARCH = 0.50                  # arch cut radius
Y_NOSE, Y_CABB = -2.58, 0.80     # cab loft: nose .. cab back wall
Y_BED0, Y_BED1 = 0.875, 2.60     # bed loft
Z_BED = 0.80                 # bed floor


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


def mat(name, hexc, rough=0.5, metal=0.0, alpha=1.0, cull=False):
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
    return m


# one material list shared by every object (index = slot)
MATL = [mat('paint', 0x808285, 0.35, 0.3, cull=True),
        mat('trim_black', 0x111113, 0.6),
        mat('glass', 0x1b2630, 0.05, alpha=0.4),
        mat('chrome', 0xd6d9de, 0.12, 1.0),
        mat('lamp_white', 0xeef2fa, 0.15),
        mat('lamp_red', 0xc0120c, 0.25),
        mat('lamp_amber', 0xff8a10, 0.25),
        mat('rim', 0xa9adb3, 0.3, 1.0),
        mat('tyre', 0x161616, 0.9),
        mat('interior', 0x2c2c2f, 0.8, cull=True),
        mat('plate', 0xf2f2f2, 0.5)]
PAINT, BLACK, GLASS, CHROME, LWHITE, LRED, LAMBER, RIM, TYRE, INTER, PLATE = range(len(MATL))


# ------------------------------------------------------------------------------------------------ helpers

def curve(keys):
    """monotone cubic (Fritsch-Carlson) through (y, value) keys; clamped at the ends"""
    xs, ys = [k[0] for k in keys], [k[1] for k in keys]
    n = len(xs)
    if n == 1:
        return lambda x: ys[0]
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


def merge(base, musts, tol):
    out = [b for b in base if all(abs(b - m) > tol for m in musts)] + list(musts)
    return sorted(set(round(v, 6) for v in out))


def link(ob):
    scene.collection.objects.link(ob)
    return ob


def bm_object(name, bm, origin=None, sharp=40):
    if origin is not None:
        bmesh.ops.translate(bm, verts=bm.verts, vec=-Vector(origin))
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    bm.free()
    for m in MATL:
        me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = True
    if sharp:
        me.set_sharp_from_angle(angle=math.radians(sharp))
    ob = bpy.data.objects.new(name, me)
    if origin is not None:
        ob.location = Vector(origin)
    return link(ob)


def add_vf(bm, verts, faces, mi):
    vs = [bm.verts.new(Vector(v)) for v in verts]
    for f in faces:
        try:
            bm.faces.new([vs[i] for i in f]).material_index = mi
        except ValueError:
            pass


def rbox(bm, lo, hi, r=0.015, seg=2, mi=BLACK):
    """an axis-aligned box from corner lo to corner hi with rounded edges"""
    lo, hi = Vector(lo), Vector(hi)
    t = bmesh.new()
    bmesh.ops.create_cube(t, size=1.0)
    c, d = (lo + hi) / 2, hi - lo
    for v in t.verts:
        v.co = Vector((c.x + v.co.x * d.x, c.y + v.co.y * d.y, c.z + v.co.z * d.z))
    if r > 0:
        bmesh.ops.bevel(t, geom=list(t.edges), offset=min(r, min(d) * 0.45), segments=seg, profile=0.5,
                        affect='EDGES', clamp_overlap=True)
    t.verts.index_update()
    verts = [v.co.copy() for v in t.verts]
    faces = [[v.index for v in f.verts] for f in t.faces]
    t.free()
    add_vf(bm, verts, faces, mi)


def tube(bm, a, b, r, mi, segs=16, r2=None):
    a, b = Vector(a), Vector(b)
    ax = (b - a).normalized()
    u = ax.orthogonal().normalized(); v = ax.cross(u)
    r2 = r if r2 is None else r2
    verts = []
    for p, rr in ((a, r), (b, r2)):
        for k in range(segs):
            t = 2 * math.pi * k / segs
            verts.append(p + (u * math.cos(t) + v * math.sin(t)) * rr)
    faces = [(k, (k + 1) % segs, segs + (k + 1) % segs, segs + k) for k in range(segs)]
    faces.append(tuple(range(segs))[::-1]); faces.append(tuple(range(segs, 2 * segs)))
    add_vf(bm, verts, faces, mi)


def fix_normals(bm, reverse=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    if reverse:
        bmesh.ops.reverse_faces(bm, faces=bm.faces)


# ------------------------------------------------------------------------------------------------ section keys
fW = curve([(-2.58, 0.885), (-2.545, 0.925), (-2.45, 0.943), (-2.2, 0.948), (-1.2, 0.948), (-0.9, 0.94),
            (0.8, 0.94), (0.9, 0.948), (2.6, 0.948)])                       # half width at the widest point
fF = curve([(-2.58, 0.56), (-2.45, 0.48), (-2.25, 0.45), (2.6, 0.45)])      # floor / sill bottom
fS = curve([(-2.58, 0.80), (2.6, 0.78)])                                    # height of the widest point
fD = curve([(-2.58, 1.00), (-2.52, 1.06), (-2.3, 1.09), (-1.15, 1.15), (-0.95, 1.20), (0.80, 1.22),
            (2.6, 1.23)])                                                   # shoulder / belt
fC = curve([(-2.58, 1.03), (-2.53, 1.10), (-2.3, 1.135), (-1.6, 1.165), (-1.12, 1.19), (-1.04, 1.215),
            (-0.50, 1.785), (-0.38, 1.82), (0.62, 1.82), (0.80, 1.80)])     # centre top
fCab = curve([(-1.12, 0.0), (-0.98, 1.0)])                                  # 1 where there is a glasshouse
fGR = curve([(-1.04, 0.86), (-0.5, 0.80), (0.8, 0.80)])                     # roof edge half width


def controls(y):
    W, zF, zS, zD, zC, c = fW(y), fF(y), fS(y), fD(y), fC(y), max(0.0, min(1.0, fCab(y)))
    A = (0.0, zF)
    B = (W * 0.86, zF)
    C = (W * 0.995, zF + (zS - zF) * 0.30)
    D = (W, zS)
    E = (W * 0.995, zS + (zD - zS) * 0.80)
    F = (W * 0.975, zD)
    Kh, Lh = (W * 0.90, zD + 0.03), (W * 0.50, zC - 0.004)
    Kc = (W * 0.94, zD + 0.025)
    Lc = (fGR(y), max(Kc[1] + 0.03, zC - 0.06))
    K = (Kh[0] + (Kc[0] - Kh[0]) * c, Kh[1] + (Kc[1] - Kh[1]) * c)
    L = (Lh[0] + (Lc[0] - Lh[0]) * c, Lh[1] + (Lc[1] - Lh[1]) * c)
    J = (0.0, zC)
    return [A, B, C, D, E, F, K, L, J]


NSEG = 8
SEG_N = [3, 2, 3, 3, 3, 2, 4, 6]          # samples per section segment (A-B, B-C, ... L-J)
base = []
for i, n in enumerate(SEG_N):
    for k in range(n):
        base.append(i + k / n)
base.append(float(NSEG))
S_GAPS = [(1.985, 2.015), (5.44, 5.56)]                  # door bottom, bonnet side
S_VALUES = merge(base, [v for g in S_GAPS for v in g] + [6.1, 6.9, 7.1], 0.045)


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
    out = Vector((c.x, 0, c.z - 0.9))
    if n.dot(out) < 0:
        n = -n
    return n.normalized() if n.length > 1e-9 else out.normalized()


# stations along the cab
Y_D0, Y_B, Y_R1 = -0.98, -0.02, 0.70      # front door front edge, B pillar, rear door rear edge
G = 0.006
Y_GAPS = {(-2.50 - G, -2.50 + G): (5.44, 9), (-1.12 - G, -1.12 + G): (5.44, 9),
          (Y_D0 - G, Y_D0 + G): (2.0, 6.0), (Y_B - G, Y_B + G): (2.0, 7.1), (Y_R1 - G, Y_R1 + G): (2.0, 6.0)}
cab_base = [Y_NOSE + (Y_CABB - Y_NOSE) * j / 54 for j in range(55)] + [-2.575, -2.565, -2.55, -2.53, -2.51]
STATIONS = merge(cab_base, [v for g in Y_GAPS for v in g] + [-1.03, -0.92, -0.50, -0.08, 0.03, 0.64, Y_NOSE, Y_CABB],
                 0.018)

P_BODY, P_DOOR_D, P_DOOR_P = 0, 1, 2


def classify(ya, yb, sa, sb, side):
    y, s = (ya + yb) / 2, (sa + sb) / 2
    if s < 1.0:
        return P_BODY, BLACK
    for (g0, g1), (s0, s1) in Y_GAPS.items():
        if abs(ya - g0) < 1e-5 and abs(yb - g1) < 1e-5 and s0 < s < s1:
            return P_BODY, BLACK
    if (abs(sa - 1.985) < 1e-5 and Y_D0 < y < Y_R1) or (abs(sa - 5.44) < 1e-5 and -2.50 < y < -1.12):
        return P_BODY, BLACK
    part = P_BODY
    if Y_D0 + G < y < Y_B - G and 2.015 < s < 7.1:
        part = P_DOOR_D if side > 0 else P_DOOR_P
    if s > 7.1 and -1.03 < y < -0.50:
        return P_BODY, GLASS                                     # windscreen
    if 6.1 < s < 6.9 and (-0.92 < y < -0.08 or 0.03 < y < 0.64):
        return part, GLASS                                       # side windows
    if Y_D0 < y < Y_R1 + G and (6.0 < s < 6.9 or (6.9 <= s < 7.1 and y > -0.50)):
        return part, BLACK                                       # window frames, B pillar (A pillar painted)
    if s > 5.56 and -1.12 + G < y < -1.03:
        return part, BLACK                                       # cowl
    return part, PAINT


# rear cab window: a rounded rectangle in the back wall
RW_C, RW_A, RW_B, RW_N = Vector((0, 1.52)), 0.50, 0.19, 5


def superellipse(d, a, b):
    th = math.atan2(d.y, d.x)
    r = (abs(math.cos(th) / a) ** RW_N + abs(math.sin(th) / b) ** RW_N) ** (-1 / RW_N)
    return r


def build_cab():
    ring = len(S_VALUES)
    order = [(s, 1) for s in S_VALUES] + [(s, -1) for s in reversed(S_VALUES[1:-1])]
    full = len(order)
    bm = bmesh.new()
    layer = bm.faces.layers.int.new('part')
    rows = []
    for y in STATIONS:
        rows.append([bm.verts.new(S(y, s, side)) for s, side in order])
    for a in range(len(STATIONS) - 1):
        for k in range(full):
            k2 = (k + 1) % full
            f = bm.faces.new((rows[a][k], rows[a][k2], rows[a + 1][k2], rows[a + 1][k]))
            sa, sb = order[k][0], order[k2][0]
            side = order[k][1] if order[k][0] != 0 else order[k2][1]
            if sa > sb:
                sa, sb = sb, sa
            p, m = classify(STATIONS[a], STATIONS[a + 1], sa, sb, side)
            f[layer] = p
            f.material_index = m
    # nose: a fan
    c = bm.verts.new(sum((v.co for v in rows[0]), Vector()) / full)
    for k in range(full):
        f = bm.faces.new((c, rows[0][(k + 1) % full], rows[0][k]))
        f.material_index = PAINT
    # back wall: ring -> frame -> window, all as rays from the window centre
    yb = STATIONS[-1]
    frame, win = [], []
    for v in rows[-1]:
        d = Vector((v.co.x, v.co.z)) - RW_C
        dn = d.normalized()
        rf = min(superellipse(d, RW_A + 0.045, RW_B + 0.045), d.length * 0.85)
        rw = min(superellipse(d, RW_A, RW_B), rf - 0.01)
        p = RW_C + dn * rf; frame.append(bm.verts.new((p.x, yb, p.y)))
        p = RW_C + dn * rw; win.append(bm.verts.new((p.x, yb, p.y)))
    for k in range(full):
        k2 = (k + 1) % full
        bm.faces.new((rows[-1][k], rows[-1][k2], frame[k2], frame[k])).material_index = PAINT
        bm.faces.new((frame[k], frame[k2], win[k2], win[k])).material_index = BLACK
    bm.faces.new(win).material_index = GLASS
    fix_normals(bm)
    return bm_object('body', bm, sharp=52)


def bed_ring(y):
    """right half of the bed's U section, from the middle of the underside to the middle of the bed floor"""
    outer = [S(y, s) for s in S_VALUES if s <= 5.0]
    F = outer[-1]
    fx, fz = F.x, F.z
    inner = [Vector((fx - 0.012, y, fz + 0.022)), Vector((fx - 0.068, y, fz + 0.022)), Vector((fx - 0.08, y, fz)),
             Vector((fx - 0.08, y, Z_BED + 0.12)), Vector((fx - 0.083, y, Z_BED + 0.03)),
             Vector((fx - 0.11, y, Z_BED)), Vector((0.45, y, Z_BED)), Vector((0.0, y, Z_BED))]
    mats = [BLACK if s < 1.0 else PAINT for s in S_VALUES if s <= 5.0][:-1] + [PAINT, PAINT, PAINT] + [BLACK] * 5
    return outer + inner, mats


def build_bed():
    ys = merge([Y_BED0 + (Y_BED1 - Y_BED0) * j / 26 for j in range(27)], [Y_BED0, Y_BED1, 2.585], 0.02)
    bm = bmesh.new()
    rows = []
    for y in ys:
        half, mats = bed_ring(y)
        left = [Vector((-p.x, p.y, p.z)) for p in reversed(half[1:-1])]
        rows.append([bm.verts.new(p) for p in half + left])
    hm = mats
    fm = hm + list(reversed(hm))           # materials of the ring edges, right then left
    n = len(rows[0])
    for a in range(len(ys) - 1):
        for k in range(n):
            k2 = (k + 1) % n
            bm.faces.new((rows[a][k], rows[a][k2], rows[a + 1][k2], rows[a + 1][k])).material_index = fm[k]
    bm.faces.new(rows[0][::-1]).material_index = PAINT
    bm.faces.new(rows[-1]).material_index = PAINT
    fix_normals(bm)
    return bm_object('bed', bm, sharp=50)


def cut_arches(ob, ys, x0=0.58):
    coll = bpy.data.collections.new('arch_cutters')
    for yc in ys:
        for side in (1, -1):
            bm = bmesh.new()
            depth = 1.6 - x0
            bmesh.ops.create_cone(bm, cap_ends=True, cap_tris=False, segments=48, radius1=ARCH, radius2=ARCH, depth=depth)
            bmesh.ops.rotate(bm, verts=bm.verts, cent=(0, 0, 0), matrix=Matrix.Rotation(math.radians(90), 3, 'Y'))
            bmesh.ops.translate(bm, verts=bm.verts, vec=(side * (x0 + depth / 2), yc, WR + 0.03))
            me = bpy.data.meshes.new('cut'); bm.to_mesh(me); bm.free()
            me.materials.append(MATL[BLACK])
            coll.objects.link(bpy.data.objects.new('cut', me))
    mod = ob.modifiers.new('arches', 'BOOLEAN')
    mod.operation = 'DIFFERENCE'
    mod.operand_type = 'COLLECTION'
    mod.collection = coll
    mod.solver = 'EXACT'
    mod.material_mode = 'TRANSFER'
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg), preserve_all_data_layers=True, depsgraph=dg)
    ob.modifiers.clear()
    old = ob.data
    ob.data = me
    bpy.data.meshes.remove(old)
    for c in list(coll.objects):
        bpy.data.meshes.remove(c.data)
    bpy.data.collections.remove(coll)
    me.set_sharp_from_angle(angle=math.radians(50))


# ------------------------------------------------------------------------------------------------ wheels

def revolve(bm, profile, segs, side, centre, mi):
    rows = []
    for k in range(segs):
        a = 2 * math.pi * k / segs
        ca, sa = math.cos(a), math.sin(a)
        rows.append([bm.verts.new(centre + Vector((w * side, r * ca, r * sa))) for w, r in profile])
    n = len(profile)
    for k in range(segs):
        k2 = (k + 1) % segs
        for i in range(n - 1):
            f = (rows[k][i], rows[k][i + 1], rows[k2][i + 1], rows[k2][i])
            if (rows[k][i].co - rows[k][i + 1].co).length < 1e-7 or (rows[k2][i].co - rows[k2][i + 1].co).length < 1e-7:
                continue
            bm.faces.new(f if side > 0 else f[::-1]).material_index = mi


def build_wheel(name, yc, side):
    centre = Vector((side * TRACK, yc, WR))
    bm = bmesh.new()
    h = WW / 2
    o = Vector((0, 0, 0))
    prof = [(-h + 0.02, 0.24), (-h, 0.29), (-h + 0.002, 0.36), (-h + 0.018, 0.405), (-h + 0.04, WR)]
    for g in (-0.04, 0.04):
        prof += [(g - 0.012, WR), (g - 0.008, WR - 0.01), (g + 0.008, WR - 0.01), (g + 0.012, WR)]
    prof += [(h - 0.04, WR), (h - 0.018, 0.405), (h - 0.002, 0.36), (h, 0.29), (h - 0.02, 0.24)]
    revolve(bm, prof, 36, side, o, TYRE)
    # rim: lip, barrel, a dark recessed face behind six spokes, hub
    revolve(bm, [(h - 0.02, 0.24), (h - 0.012, 0.236), (h - 0.022, 0.222), (h - 0.05, 0.215), (-h + 0.02, 0.215),
                 (-h + 0.02, 0.24)], 36, side, o, RIM)
    revolve(bm, [(h - 0.05, 0.215), (h - 0.08, 0.2), (h - 0.08, 0.0)], 24, side, o, BLACK)
    revolve(bm, [(h - 0.075, 0.085), (h - 0.03, 0.08), (h - 0.022, 0.06), (h - 0.018, 0.0)], 18, side, o, RIM)
    for k in range(6):
        a = 2 * math.pi * k / 6 + 0.3
        rad, tan = Vector((0, math.cos(a), math.sin(a))), Vector((0, -math.sin(a), math.cos(a)))
        vs = []
        for r, w, wd in ((0.07, h - 0.03, 0.035), (0.215, h - 0.045, 0.026)):
            for dw, dt in ((0.012, 1), (0.012, -1), (-0.02, -1), (-0.02, 1)):
                vs.append(Vector((side * (w + dw), 0, 0)) + rad * r + tan * wd * dt)
        faces = [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (3, 2, 1, 0), (4, 5, 6, 7)]
        add_vf(bm, vs, faces, RIM)
    # wheel nuts
    for k in range(6):
        a = 2 * math.pi * k / 6
        p = Vector((0, math.cos(a) * 0.055, math.sin(a) * 0.055))
        tube(bm, p + Vector((side * (h - 0.03), 0, 0)), p + Vector((side * (h - 0.012), 0, 0)), 0.009, CHROME, 6)
    fix_normals(bm)
    ob = bm_object(name, bm, sharp=45)
    ob.location = centre
    return ob


# ------------------------------------------------------------------------------------------------ build

body = build_cab()
cut_arches(body, (YF,))
bed = build_bed()
cut_arches(bed, (YR,), x0=0.60)

# doors: pulled out of the cab by their part tag, origin on the front hinge line
doors = {}
for part, name, side in ((P_DOOR_D, 'door_dside_f', 1), (P_DOOR_P, 'door_pside_f', -1)):
    bm = bmesh.new(); bm.from_mesh(body.data)
    L = bm.faces.layers.int.get('part')
    bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[L] != part], context='FACES')
    # mirror: arm and a tall towing-style head, glass on its back
    x0 = S(-0.86, 6.0).x
    def X(a, b): return (side * a, side * b) if side > 0 else (side * b, side * a)
    xa, xb = X(x0 - 0.02, 0.955)
    rbox(bm, (xa, -0.90, 1.26), (xb, -0.84, 1.31), 0.01, 1, BLACK)
    xa, xb = X(0.925, 1.005)
    rbox(bm, (xa, -0.90, 1.22), (xb, -0.80, 1.47), 0.025, 2, BLACK)
    xa, xb = X(0.935, 0.995)
    rbox(bm, (xa, -0.81, 1.235), (xb, -0.795, 1.455), 0.006, 1, CHROME)
    # handle
    xh = S(-0.30, 4.6).x
    xa, xb = X(xh - 0.01, xh + 0.018)
    rbox(bm, (xa, -0.40, 1.075), (xb, -0.25, 1.11), 0.012, 2, CHROME)
    hinge = Vector((side * S(Y_D0, 4.0).x, Y_D0, 0.85))
    doors[name] = bm_object(name, bm, origin=hinge, sharp=52)
bm = bmesh.new(); bm.from_mesh(body.data)
L = bm.faces.layers.int.get('part')
bmesh.ops.delete(bm, geom=[f for f in bm.faces if f[L] != P_BODY], context='FACES')
bm.to_mesh(body.data); bm.free()
body.data.set_sharp_from_angle(angle=math.radians(52))

# ---- details
bm = bmesh.new()
for side in (1, -1):
    def X(a, b): return (side * a, side * b) if side > 0 else (side * b, side * a)
    # headlamps with a chrome bezel, amber indicator below
    xa, xb = X(0.63, 0.905)
    rbox(bm, (xa, -2.605, 0.855), (xb, -2.47, 1.02), 0.03, 2, CHROME)
    xa, xb = X(0.645, 0.895)
    rbox(bm, (xa, -2.615, 0.87), (xb, -2.50, 1.005), 0.025, 2, LWHITE)
    xa, xb = X(0.66, 0.90)
    rbox(bm, (xa, -2.60, 0.795), (xb, -2.50, 0.845), 0.015, 1, LAMBER)
    # fog lamps in the lower bumper
    xa, xb = X(0.66, 0.80)
    rbox(bm, (xa, -2.672, 0.43), (xb, -2.60, 0.48), 0.012, 1, LWHITE)
    # tail lamps on the bed's rear pillars: red, white reversing light, amber indicator
    xa, xb = X(0.846, 0.952)
    rbox(bm, (xa, 2.53, 0.84), (xb, 2.617, 1.20), 0.02, 2, LRED)
    xa, xb = X(0.856, 0.945)
    rbox(bm, (xa, 2.56, 0.99), (xb, 2.622, 1.06), 0.01, 1, LWHITE)
    rbox(bm, (xa, 2.56, 0.87), (xb, 2.622, 0.93), 0.01, 1, LAMBER)
    # side steps with brackets
    xa, xb = X(0.80, 0.965)
    rbox(bm, (xa, -0.93, 0.33), (xb, 0.72, 0.385), 0.02, 2, BLACK)
    for yb_ in (-0.6, 0.4):
        xa, xb = X(0.72, 0.84)
        rbox(bm, (xa, yb_ - 0.03, 0.35), (xb, yb_ + 0.03, 0.47), 0.0, 1, BLACK)
    # rear door handle
    xh = S(0.45, 4.6).x
    xa, xb = X(xh - 0.01, xh + 0.018)
    rbox(bm, (xa, 0.38, 1.075), (xb, 0.53, 1.11), 0.012, 2, CHROME)
    # wheel-arch flares: a black band round the top of each arch
    for yc in (YF, YR):
        rows = []
        segs = 22
        for k in range(segs + 1):
            a = math.radians(-8 + 196 * k / segs)
            dy, dz = -math.cos(a), math.sin(a)
            ring = []
            for r, x in ((ARCH - 0.005, 0.90), (ARCH - 0.005, 0.975), (ARCH + 0.03, 0.988), (ARCH + 0.085, 0.975),
                         (ARCH + 0.095, 0.93)):
                ring.append(Vector((side * x, yc + dy * r, WR + 0.03 + dz * r)))
            rows.append(ring)
        vs = [p for r_ in rows for p in r_]
        n = 5
        fs = [(a * n + i, a * n + i + 1, (a + 1) * n + i + 1, (a + 1) * n + i) for a in range(segs) for i in range(n - 1)]
        fs += [tuple(range(n))[::-1], tuple(range(segs * n, segs * n + n))]
        add_vf(bm, vs, fs, BLACK)
    # bed wheel tubs (cover the arch cut through the bed floor)
    xa, xb = X(0.57, 0.85)
    rbox(bm, (xa, YR - 0.57, Z_BED - 0.02), (xb, YR + 0.57, 1.0), 0.06, 3, BLACK)

# grille: chrome surround, black mesh, two chrome bars
rbox(bm, (-0.625, -2.605, 0.62), (0.625, -2.55, 1.05), 0.04, 2, CHROME)
rbox(bm, (-0.585, -2.618, 0.655), (0.585, -2.57, 1.015), 0.02, 1, BLACK)
for z in (0.76, 0.89):
    rbox(bm, (-0.58, -2.63, z - 0.018), (0.58, -2.60, z + 0.018), 0.012, 1, CHROME)
# front bumper: painted upper, black lower with the plate
rbox(bm, (-0.965, -2.655, 0.50), (0.965, -2.42, 0.665), 0.05, 3, PAINT)
rbox(bm, (-0.93, -2.665, 0.33), (0.93, -2.44, 0.51), 0.04, 2, BLACK)
rbox(bm, (-0.26, -2.674, 0.52), (0.26, -2.65, 0.63), 0.006, 1, PLATE)
rbox(bm, (-0.42, -2.668, 0.335), (0.42, -2.55, 0.37), 0.012, 1, CHROME)      # skid plate edge
# rear step bumper: chrome, black step pad, plate
rbox(bm, (-0.955, 2.53, 0.40), (0.955, 2.665, 0.625), 0.045, 3, CHROME)
rbox(bm, (-0.32, 2.56, 0.615), (0.32, 2.66, 0.635), 0.008, 1, BLACK)
rbox(bm, (-0.26, 2.66, 0.445), (0.26, 2.674, 0.555), 0.006, 1, PLATE)
# tailgate with a black handle
rbox(bm, (-0.84, 2.525, Z_BED + 0.005), (0.84, 2.598, 1.245), 0.02, 2, PAINT)
rbox(bm, (-0.14, 2.594, 1.15), (0.14, 2.606, 1.20), 0.008, 1, BLACK)
# third brake light on the cab's back edge
rbox(bm, (-0.16, Y_CABB - 0.02, 1.745), (0.16, Y_CABB + 0.02, 1.775), 0.008, 1, LRED)
# rubbing strip low on the bed sides and the front fenders, and a black bed-rail cap
fix_normals(bm)
details = bm_object('details', bm, sharp=40)

# ---- interior: liner, floor, dash, seats, back wall
bm = bmesh.new()
ys = [y for y in STATIONS if -0.97 <= y <= Y_CABB - 0.02]
lso = [s for s in S_VALUES if s >= 2.0]
order = [(s, 1) for s in lso] + [(s, -1) for s in reversed(lso[:-1])]
rows = [[bm.verts.new(S(y, s, sd) - normal(y, s, sd) * 0.025) for s, sd in order] for y in ys]
for a in range(len(ys) - 1):
    for k in range(len(order) - 1):
        if (order[k][1] != order[k + 1][1]) and order[k][0] != 8.0:
            continue
        sa, sb = sorted((order[k][0], order[k + 1][0]))
        if classify(ys[a], ys[a + 1], sa, sb, order[k][1])[1] == GLASS:
            continue
        bm.faces.new((rows[a][k], rows[a][k + 1], rows[a + 1][k + 1], rows[a + 1][k])).material_index = INTER
fix_normals(bm, reverse=True)
liner = bm
bm = bmesh.new()
rbox(bm, (-0.86, -1.0, 0.46), (0.86, 0.76, 0.52), 0.0, 1, INTER)                     # floor
rbox(bm, (-0.88, -1.06, 0.52), (0.88, -0.78, 1.0), 0.04, 2, INTER)                   # dash body
rbox(bm, (-0.88, -1.05, 0.98), (0.88, -0.70, 1.12), 0.05, 2, BLACK)                  # dash top
rbox(bm, (-0.12, -0.82, 0.52), (0.12, -0.30, 0.78), 0.04, 2, BLACK)                  # console
rbox(bm, (0.24, -0.735, 1.02), (0.56, -0.70, 1.10), 0.015, 1, BLACK)                 # instrument hood
for xc in (0.40, -0.40):                                                             # front seats
    rbox(bm, (xc - 0.24, -0.40, 0.62), (xc + 0.24, -0.02, 0.76), 0.05, 2, INTER)
    rbox(bm, (xc - 0.24, -0.02, 0.70), (xc + 0.24, 0.08, 1.38), 0.05, 2, INTER)
    rbox(bm, (xc - 0.13, 0.0, 1.40), (xc + 0.13, 0.08, 1.54), 0.03, 2, INTER)
rbox(bm, (-0.82, 0.30, 0.62), (0.82, 0.66, 0.76), 0.05, 2, INTER)                   # rear bench
rbox(bm, (-0.82, 0.62, 0.72), (0.82, 0.74, 1.30), 0.05, 2, INTER)
for xc in (-0.5, 0.0, 0.5):
    rbox(bm, (xc - 0.12, 0.64, 1.31), (xc + 0.12, 0.72, 1.43), 0.03, 2, INTER)
rbox(bm, (-0.86, 0.755, 0.50), (0.86, 0.775, 1.30), 0.0, 1, INTER)                  # back wall round the window
for xs in (1, -1):
    for z0, z1, xo in ((1.30, 1.50, 0.85), (1.50, 1.70, 0.78)):
        rbox(bm, (min(xs * 0.56, xs * xo), 0.755, z0), (max(xs * 0.56, xs * xo), 0.775, z1), 0.0, 1, INTER)
rbox(bm, (-0.56, 0.755, 1.70), (0.56, 0.775, 1.75), 0.0, 1, INTER)
fix_normals(bm)
me = bpy.data.meshes.new('_l'); liner.to_mesh(me); liner.free(); bm.from_mesh(me); bpy.data.meshes.remove(me)
interior = bm_object('interior', bm, sharp=40)

# ---- steering wheel (driver on +X), origin on the hub, rim facing the driver
c = Vector((0.40, -0.66, 1.03))
n = Vector((0, math.cos(math.radians(28)), math.sin(math.radians(28))))
u = Vector((1, 0, 0)); v = n.cross(u)
bm = bmesh.new()
rows = []
for k in range(28):
    a = 2 * math.pi * k / 28
    rows.append([bm.verts.new(c + (u * math.cos(a) + v * math.sin(a)) * (0.18 + 0.018 * math.cos(b)) + n * 0.018 * math.sin(b))
                 for b in [2 * math.pi * j / 8 for j in range(8)]])
for k in range(28):
    for j in range(8):
        bm.faces.new((rows[k][j], rows[k][(j + 1) % 8], rows[(k + 1) % 28][(j + 1) % 8], rows[(k + 1) % 28][j])).material_index = BLACK
tube(bm, c - n * 0.02, c + n * 0.03, 0.055, BLACK, 16)
for a in (0, math.pi, -math.pi / 2):
    d = u * math.cos(a) + v * math.sin(a)
    tube(bm, c + d * 0.04, c + d * 0.175, 0.014, BLACK, 6)
tube(bm, c - n * 0.02, c - n * 0.30, 0.03, BLACK, 8)
fix_normals(bm)
bm_object('steeringw', bm, origin=c, sharp=60)

# ---- wheels
for nm, yc, side in (('wheel_lf', YF, 1), ('wheel_rf', YF, -1), ('wheel_lr', YR, 1), ('wheel_rr', YR, -1)):
    build_wheel(nm, yc, side)

# ---- stats and export
bpy.context.view_layer.update()
tris = 0
lo, hi = Vector((1e9,) * 3), Vector((-1e9,) * 3)
for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    tris += sum(len(p.vertices) - 2 for p in ob.data.polygons)
    for vv in ob.data.vertices:
        w = ob.matrix_world @ vv.co
        lo = Vector(map(min, lo, w)); hi = Vector(map(max, hi, w))
print(f'PICKUP STATS tris={tris} bbox L={hi.y - lo.y:.3f} W={hi.x - lo.x:.3f} H={hi.z - lo.z:.3f} '
      f'lo={tuple(round(x, 3) for x in lo)} hi={tuple(round(x, 3) for x in hi)}')

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('PICKUP OK ->', OUT)
