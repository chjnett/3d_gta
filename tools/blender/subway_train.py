# Seoul Metro Line 2 rolling stock for the elevated line (src/render/subway.js): a stainless-steel car with the
# line's green band, modelled to the same plan the game's car interior is cut for (17.5 m long, 3.12 m wide,
# four door pairs a side at z = ±2.2 / ±6.6, windows at z = 0 / ±4.4 / ±8.0).
#
#   cab    a driving car: a raked black windscreen, the destination sign above it, the green band across the
#          nose, head and tail lamps, an anticlimber and coupler, the driver's door on each side
#   mid    a middle car with a pantograph
#   plain  a middle car without one (the rider's car)
#
# Each object is one car in the game's frame (+z forward, rails at y 0), named for its kind. Every material is
# named "<part>_<what>", where <part> is how the game shades it: body, roof, door, glass, dark, stripe, head,
# tail, sign. The shell is single-sided and faces out, so from inside the rider's car only its interior shows.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b -P tools/blender/subway_train.py -- \
#       src/public/models/subway_train.glb [out.blend]
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/subway_train.glb'
BLEND = argv[1] if len(argv) > 1 else None
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

CAR_LEN = 17.5
H = CAR_LEN / 2
DOORS = [-6.6, -2.2, 2.2, 6.6]
WINS = [(-4.4, 2.9), (0.0, 2.9), (4.4, 2.9), (-8.0, 0.8), (8.0, 0.8)]
WIN_Y = (2.0, 3.05)
DOOR_Y = (1.0, 3.15)
DOOR_W = 1.36
DGLASS = [(-0.33, 0.42), (0.33, 0.42)]     # the two windows in a door pair
DGLASS_Y = (2.05, 3.0)
STRIPE_Y = (1.62, 1.95)
TOPBAND_Y = (3.18, 3.27)
NOSE = 8.2                                  # where the cab's nose starts rounding


def G(x, y, z):
    """game frame (x right, y up, z forward) -> Blender (x, -z, y); the glTF exporter turns it back"""
    return Vector((x, -z, y))


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    MATS[name] = m
    return m


M = {
    'body': mat('body_stainless', 0xc3c7cb, 0.28, 0.85),
    'door': mat('door_stainless', 0xd4d7da, 0.28, 0.85),
    'roof': mat('roof_grey', 0x9ba0a5, 0.6, 0.6),
    'ac': mat('roof_ac', 0xb6babe, 0.5, 0.5),
    'glass': mat('glass_tinted', 0x0b0d10, 0.05, 0.5),
    'frame': mat('dark_frame', 0x1c1f22, 0.6),
    'under': mat('dark_under', 0x2a2d30, 0.85),
    'bogie': mat('dark_bogie', 0x232527, 0.7, 0.2),
    'wheel': mat('dark_wheel', 0x55585b, 0.4, 0.7),
    'spring': mat('dark_spring', 0x8a3a24, 0.6),
    'rubber': mat('dark_rubber', 0x151617, 0.9),
    'stripe': mat('stripe_green', 0x33a23d, 0.35),
    'head': mat('head_lamp', 0xd9dbe0, 0.2),
    'tail': mat('tail_lamp', 0x6b0505, 0.2),
    'sign': mat('sign_led', 0x0d0802, 0.2),
    'badge': mat('stripe_badge', 0x33a23d, 0.3),
    'white': mat('body_white', 0xf2f2ee, 0.4),
    'panto': mat('dark_panto', 0x3a3d40, 0.4, 0.6),
    'insul': mat('dark_insulator', 0x7a4a2e, 0.5),
}


def link(name, me):
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


def mesh(name, verts, faces, mats, fmat=None, smooth=False):
    """verts in the game frame; mats a list of materials, fmat the material index per face"""
    me = bpy.data.meshes.new(name)
    me.from_pydata([G(*v) for v in verts], [], faces)
    for m in mats:
        me.materials.append(m)
    if fmat:
        for p, k in zip(me.polygons, fmat):
            p.material_index = k
    for p in me.polygons:
        p.use_smooth = smooth
    me.validate()
    return link(name, me)


def box(name, c, s, m, bevel=0.0):
    x, y, z = c
    a, b, d = s[0] / 2, s[1] / 2, s[2] / 2
    v = [(x + i * a, y + j * b, z + k * d) for i in (-1, 1) for j in (-1, 1) for k in (-1, 1)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    ob = mesh(name, v, f, [m])
    fix_normals(ob)
    if bevel:
        bv = ob.modifiers.new('bev', 'BEVEL'); bv.width = bevel; bv.segments = 2
    return ob


def cyl(name, c, r, h, m, axis='x', n=16, r2=None):
    """a capped cylinder centred at c along the game axis"""
    r2 = r if r2 is None else r2
    verts = []
    for t, rr in ((-h / 2, r), (h / 2, r2)):
        for k in range(n):
            a = 2 * math.pi * k / n
            u, w = rr * math.cos(a), rr * math.sin(a)
            verts.append({'x': (c[0] + t, c[1] + u, c[2] + w), 'y': (c[0] + u, c[1] + t, c[2] + w), 'z': (c[0] + u, c[1] + w, c[2] + t)}[axis])
    faces = [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)] + [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    ob = mesh(name, verts, faces, [m], smooth=True)
    fix_normals(ob)
    return ob


def fix_normals(ob):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data); bm.free()


def join(objs, name):
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        for md in list(o.modifiers):
            bpy.context.view_layer.objects.active = o
            bpy.ops.object.modifier_apply(modifier=md.name)
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    ob = bpy.context.active_object
    ob.name = name
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.mesh.remove_doubles(threshold=0.0005)
    bpy.ops.object.mode_set(mode='OBJECT')
    return ob


# ------------------------------------------------------------------------------------------------ the shell
# The cross-section's right half, bottom centre to roof centre. Extra points on the flat side split it at every
# height where the paint, windows or doors change, so faces can be told apart by where they are.
SIDE_Y = sorted({1.15, 1.3, DOOR_Y[0] + 0.02, STRIPE_Y[0], STRIPE_Y[1], WIN_Y[0], DGLASS_Y[0], DGLASS_Y[1], WIN_Y[1],
                 DOOR_Y[1], 2.5, 2.95})
PROFILE = [(0.0, 0.95), (0.8, 0.95), (1.46, 0.95), (1.53, 1.0)] + [(1.56, y) for y in SIDE_Y if y <= 2.95] + \
          [(1.545, 3.12), (1.53, TOPBAND_Y[0]), (1.52, TOPBAND_Y[1]), (1.47, 3.42), (1.36, 3.58), (1.15, 3.68), (0.8, 3.74), (0.4, 3.76), (0.0, 3.765)]
RING = [(-x, y) for x, y in reversed(PROFILE[1:])] + PROFILE[1:-1]    # a closed ring, the centre points once


def zbreaks(cab):
    zs = {-H, H, 0.0}
    for c, w in WINS:
        for e in (c - w / 2 - 0.05, c - w / 2, c + w / 2, c + w / 2 + 0.05):
            zs.add(round(e, 3))
    for d in DOORS:
        for e in (-DOOR_W / 2 - 0.04, -DOOR_W / 2, DOOR_W / 2, DOOR_W / 2 + 0.04, 0.0):
            zs.add(round(d + e, 3))
        for dz, w in DGLASS:
            zs.update({round(d + dz - w / 2, 3), round(d + dz + w / 2, 3)})
    if cab:
        zs.update({NOSE - 0.72, NOSE - 0.62, NOSE - 0.2, NOSE - 0.1})
    zs = sorted(z for z in zs if -H <= z <= H)
    out = []
    for a, b in zip(zs, zs[1:]):
        n = max(1, math.ceil((b - a) / 0.6))
        out += [a + (b - a) * k / n for k in range(n)]
    out.append(zs[-1])
    if cab:
        out = [z for z in out if z < NOSE] + [NOSE + (H - NOSE) * k / 6 for k in range(7)]
    return out


def in_any(z, spans, pad=0.0):
    return any(c - w / 2 - pad <= z <= c + w / 2 + pad for c, w in spans)


def side_part(x, y, z, cab):
    """what a face on the car's side is at (centre x, y, z)"""
    if abs(x) < 1.5 or y < 1.0:
        return 'roof' if y > 3.4 else 'body'
    if TOPBAND_Y[0] <= y <= TOPBAND_Y[1]:
        return 'stripe'
    if STRIPE_Y[0] <= y <= STRIPE_Y[1]:                    # the band runs on across the doors
        return 'stripe'
    door = next((d for d in DOORS if abs(z - d) <= DOOR_W / 2 + 0.04), None)
    if cab and NOSE - 0.72 <= z <= NOSE - 0.1:            # the driver's door
        if DOOR_Y[0] <= y <= DOOR_Y[1]:
            return 'glass' if 2.1 <= y <= 2.95 and NOSE - 0.62 <= z <= NOSE - 0.2 else 'door'
    if door is not None and DOOR_Y[0] <= y <= DOOR_Y[1]:
        if abs(z - door) > DOOR_W / 2 or abs(z - door) < 0.012:
            return 'frame'                                   # the recess and the split between the leaves
        if DGLASS_Y[0] <= y <= DGLASS_Y[1] and in_any(z - door, DGLASS):
            return 'glass'
        return 'door'
    wins = [w for w in WINS if not (cab and w[0] > 7)]
    if WIN_Y[0] - 0.05 <= y <= WIN_Y[1] + 0.05 and in_any(z, wins, 0.05):
        return 'glass' if WIN_Y[0] <= y <= WIN_Y[1] and in_any(z, wins) else 'frame'
    return 'body'


def nose(z, x, y):
    """the cab's nose: the plan's corners round off and the windscreen leans back"""
    if z <= NOSE:
        return x, z
    t = (z - NOSE) / (H - NOSE)
    r = 0.55
    inset = r - math.sqrt(max(0.0, r * r - (t * r) ** 2))
    xs = math.copysign(max(0.0, abs(x) - inset * (abs(x) / 1.56)), x)
    rake = 0.32 * max(0.0, min(1.0, (y - 1.9) / 1.4)) ** 1.3 * t
    return xs, z - rake


def shell(name, cab):
    zs = zbreaks(cab)
    n = len(RING)
    verts, faces, fm = [], [], []
    keys = list(M.keys())
    for z in zs:
        for x, y in RING:
            if cab:
                x2, z2 = nose(z, x, y)
                verts.append((x2, y, z2))
            else:
                verts.append((x, y, z))
    for i in range(len(zs) - 1):
        for k in range(n):
            k2 = (k + 1) % n
            q = (i * n + k, (i + 1) * n + k, (i + 1) * n + k2, i * n + k2)
            cx = sum(verts[j][0] for j in q) / 4; cy = sum(verts[j][1] for j in q) / 4; cz = sum(verts[j][2] for j in q) / 4
            if cab and cz > NOSE:                            # the nose's rounded corners: the windscreen wraps round
                part = ('roof' if cy > 3.4 else 'stripe' if STRIPE_Y[0] <= cy <= STRIPE_Y[1] + 0.02 else
                        'glass' if 1.95 <= cy <= 3.12 else 'frame' if 1.88 <= cy <= 3.2 else 'body')
            else:
                part = side_part(cx, cy, cz, cab)
            faces.append(q); fm.append(keys.index(part))
    # the ends: a flat bulkhead at the back (and the front of a middle car); the cab's front face
    last = len(zs) - 1
    right = PROFILE[1:]                                      # bottom to roof centre, x >= 0
    for end, idx in ((-1, 0), (1, last)):
        if end > 0 and cab:
            fv, ff, fmf = front_face(verts, idx * n, n)
            base = len(verts)
            verts += fv
            faces += [tuple(base + j for j in f) for f in ff]; fm += [keys.index(p) for p in fmf]
            continue
        ring = list(range(idx * n, idx * n + n))
        faces.append(tuple(ring) if end < 0 else tuple(reversed(ring))); fm.append(keys.index('body'))
    ob = mesh(name, verts, faces, list(M.values()), fm)
    fix_normals(ob)
    return ob


def front_face(verts, start, n):
    """the cab's front: horizontal strips between the nose ring's left and right points, split across into columns,
    each quad painted by where it is (windscreen, sign, band, stainless)"""
    ring = verts[start:start + n]
    # the ring runs: left side from the roof centre down to the bottom, then the right side back up
    half = (n + 1) // 2
    rights = sorted([p for p in ring if p[0] >= -1e-6], key=lambda p: (p[1], -p[0]))
    # one point per height on the right; the left mirrors it
    levels = []
    for p in rights:
        if not levels or abs(p[1] - levels[-1][1]) > 1e-4:
            levels.append(p)
    cols = [-1.0, -0.82, -0.62, -0.42, -0.21, 0.0, 0.21, 0.42, 0.62, 0.82, 1.0]   # fractions of the half-width
    vv, ff, pp = [], [], []
    def vid(i, c):
        x, y, z = levels[i]
        return (x * c, y, z)
    grid = {}
    for i in range(len(levels)):
        for j, c in enumerate(cols):
            grid[(i, j)] = len(vv); vv.append(vid(i, c))
    for i in range(len(levels) - 1):
        for j in range(len(cols) - 1):
            q = (grid[(i, j)], grid[(i, j + 1)], grid[(i + 1, j + 1)], grid[(i + 1, j)])
            cx = sum(vv[k][0] for k in q) / 4; cy = sum(vv[k][1] for k in q) / 4
            w = max(levels[i][0], levels[i + 1][0])
            if 1.95 <= cy <= 3.12 and abs(cx) < w - 0.12:
                part = 'glass'
            elif 3.2 <= cy <= 3.45 and abs(cx) < 0.85:
                part = 'sign'
            elif STRIPE_Y[0] <= cy <= STRIPE_Y[1] + 0.02:
                part = 'stripe'
            elif 1.88 <= cy <= 3.2 and abs(cx) >= w - 0.12:
                part = 'frame'
            elif cy > 3.45:
                part = 'roof'
            else:
                part = 'body'
            ff.append(q); pp.append(part)
    return vv, ff, pp


# ------------------------------------------------------------------------------------------------ fittings
def bogie(prefix, zc, parts):
    """a two-axle bogie: side frames, wheels with axle boxes, coil springs, brake units, a bolster"""
    for sx in (-1, 1):
        parts.append(box(f'{prefix}frame{sx}', (sx * 0.95, 0.55, zc), (0.16, 0.32, 2.7), M['bogie'], bevel=0.03))
        for dz in (-0.95, 0.95):
            parts.append(cyl(f'{prefix}wheel{sx}{dz}', (sx * 0.72, 0.43, zc + dz), 0.43, 0.12, M['wheel'], 'x', 20))
            parts.append(cyl(f'{prefix}hub{sx}{dz}', (sx * 0.8, 0.43, zc + dz), 0.18, 0.06, M['bogie'], 'x', 12))
            parts.append(box(f'{prefix}axlebox{sx}{dz}', (sx * 1.02, 0.43, zc + dz), (0.2, 0.26, 0.34), M['bogie'], bevel=0.02))
            parts.append(cyl(f'{prefix}spring{sx}{dz}', (sx * 1.02, 0.66, zc + dz), 0.09, 0.2, M['spring'], 'y', 10))
            parts.append(box(f'{prefix}brake{sx}{dz}', (sx * 0.95, 0.5, zc + dz * 0.55), (0.14, 0.22, 0.3), M['under']))
    parts.append(box(f'{prefix}bolster', (0, 0.7, zc), (2.0, 0.22, 0.5), M['bogie'], bevel=0.02))
    for dz in (-0.95, 0.95):
        parts.append(cyl(f'{prefix}axle{dz}', (0, 0.43, zc + dz), 0.07, 1.5, M['bogie'], 'x', 8))
    parts.append(cyl(f'{prefix}airbag', (0, 0.86, zc), 0.28, 0.14, M['rubber'], 'y', 14))


def underframe(parts, cab):
    # skirts between the bogies, equipment boxes under the floor
    parts.append(box('skirtL', (1.42, 0.8, 0), (0.05, 0.3, 9.4), M['under']))
    parts.append(box('skirtR', (-1.42, 0.8, 0), (0.05, 0.3, 9.4), M['under']))
    for z, w, x in ((-3.2, 2.2, 0.55), (-0.4, 1.6, -0.5), (1.6, 1.8, 0.45), (3.6, 1.4, -0.45)):
        parts.append(box(f'equip{z}', (x, 0.72, z), (0.95, 0.42, w), M['under'], bevel=0.02))
    for zc in (-5.9, 5.9):
        bogie(f'bogie{zc}_', zc, parts)


def roof(parts, panto):
    for z in (-4.6, 4.6):     # air-conditioning units: a rounded box with louvres along both sides
        parts.append(box(f'ac{z}', (0, 3.88, z), (1.9, 0.3, 2.6), M['ac'], bevel=0.08))
        for k in range(9):
            for sx in (-1, 1):
                parts.append(box(f'louvre{z}{k}{sx}', (sx * 0.955, 3.86, z - 1.0 + k * 0.25), (0.02, 0.16, 0.12), M['frame']))
    parts.append(box('roofwalk', (0, 3.77, 0), (0.5, 0.02, 4.6), M['frame']))
    if panto:
        # a single-arm pantograph, folded down on insulators over the middle of the car
        for sx in (-1, 1):
            for z in (-0.9, 0.9):
                parts.append(cyl(f'insul{sx}{z}', (sx * 0.55, 3.86, z), 0.06, 0.18, M['insul'], 'y', 10))
        parts.append(box('pbase', (0, 3.98, 0), (1.3, 0.08, 2.0), M['panto']))
        arm = [(0, 3.99, 0.85), (0, 4.45, -0.4), (0, 4.8, 0.45)]      # raised to the contact wire, 4.85 over the rails
        for i, (a, b) in enumerate(zip(arm, arm[1:])):
            ln = math.dist(a, b)
            ob = cyl(f'parm{i}', ((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2), 0.035, ln, M['panto'], 'z', 8)
            # tilt the arm (built along the game's z, Blender's -y) up toward b, about its centre
            R = Matrix.Rotation(math.atan2(-(b[1] - a[1]), b[2] - a[2]), 3, 'X')
            ctr = G((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2)
            for v in ob.data.vertices:
                v.co = ctr + R @ (v.co - ctr)
            parts.append(ob)
        parts.append(box('phead', (0, 4.81, 0.45), (1.6, 0.05, 0.12), M['panto']))
        for sx in (-1, 1):
            parts.append(box(f'phorn{sx}', (sx * 0.86, 4.78, 0.45), (0.14, 0.04, 0.1), M['panto']))


def ends(parts, cab):
    # gangway bellows and a coupler at each inner end
    for e in ((-1,) if cab else (-1, 1)):
        parts.append(box(f'bellows{e}', (0, 2.1, e * (H + 0.22)), (1.3, 2.2, 0.44), M['rubber']))
        for k in range(5):
            parts.append(box(f'fold{e}{k}', (0, 2.1, e * (H + 0.04 + k * 0.08)), (1.36, 2.26, 0.025), M['under']))
        parts.append(box(f'coupler{e}', (0, 0.85, e * (H + 0.25)), (0.3, 0.22, 0.5), M['bogie']))


def cab_front(parts):
    z = H
    parts.append(box('anticlimber', (0, 1.08, z + 0.06), (2.6, 0.22, 0.14), M['frame'], bevel=0.02))
    parts.append(box('skirtF', (0, 0.62, z - 0.05), (2.6, 0.5, 0.12), M['under'], bevel=0.02))
    parts.append(box('couplerF', (0, 0.82, z + 0.25), (0.3, 0.22, 0.5), M['bogie']))
    for sx in (-1, 1):
        parts.append(cyl(f'head{sx}', (sx * 1.05, 1.36, z + 0.012), 0.11, 0.04, M['head'], 'z', 16))
        parts.append(cyl(f'headring{sx}', (sx * 1.05, 1.36, z + 0.004), 0.14, 0.03, M['frame'], 'z', 16))
        parts.append(box(f'tail{sx}', (sx * 0.66, 1.36, z + 0.01), (0.22, 0.12, 0.04), M['tail']))
        parts.append(box(f'wiper{sx}', (sx * 0.45, 2.1, z - 0.03), (0.6, 0.02, 0.02), M['frame']))
    # the line badge: a green disc with a white ring under the sign
    parts.append(cyl('badge', (0.0, 1.45, z + 0.012), 0.13, 0.03, M['white'], 'z', 20))
    parts.append(cyl('badgeIn', (0.0, 1.45, z + 0.022), 0.105, 0.03, M['badge'], 'z', 20))
    for sx in (-1, 1):   # grab handles beside the driver's door
        parts.append(box(f'handle{sx}', (sx * 1.585, 1.9, NOSE - 0.04), (0.03, 0.6, 0.03), M['frame']))


def side_signs(parts):
    for sx in (-1, 1):   # small destination LEDs above the first window
        parts.append(box(f'sidesign{sx}', (sx * 1.552, 3.1, -4.4), (0.02, 0.1, 0.9), M['sign']))


def build(kind):
    cab = kind == 'cab'
    parts = [shell(f'{kind}_shell', cab)]
    underframe(parts, cab)
    roof(parts, kind == 'mid')
    ends(parts, cab)
    side_signs(parts)
    if cab:
        cab_front(parts)
    ob = join(parts, kind)
    return ob


cars = [build('cab'), build('mid'), build('plain')]
for i, ob in enumerate(cars):
    ob.location.x = (i - 1) * 5.0          # side by side in the file; the game reads each car's own frame
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
for ob in cars:
    e = ob.evaluated_get(dg); me = e.to_mesh()
    print('CAR', ob.name, sum(len(p.vertices) - 2 for p in me.polygons), 'tris')
    e.to_mesh_clear()
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
# export with each car back at the origin, so its own frame is the car's
for ob in cars:
    ob.location.x = 0
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
for i, ob in enumerate(cars):
    ob.location.x = (i - 1) * 5.0
print('TRAIN OK ->', OUT)
