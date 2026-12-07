# The protagonist, modelled in Blender from the character sheet: an East Asian man in his thirties with a
# swept-back undercut and a short beard, a black leather biker jacket worn open over a white graphic tee, a gold
# chain and a gold watch, dark grey straight jeans and black lace-up boots.
#
# Run headless:  blender -b -P tools/blender/hero.py -- src/public/models/hero.glb tools/blender/hero.blend
#
# Everything is built from code: lofted superellipse sections for the torso, the tee and the boots; tubes along
# paths (with elliptical sections) for the limbs, fingers, neck, nose and brows; a UV sphere reshaped by hand
# for the head, with shells cut from it for the hair, the fade and the beard. Subdivision smooths it all. The
# mesh is exported in the game's bind pose (feet at 0, facing +z in three.js, arms hanging); the game binds it
# to its own 20-bone skeleton and computes the skin weights, so the procedural animation carries over. Each
# object's name starts with its rig group ("torso__jacket", "armL__sleeve", ...), which tells the game which
# bones may move it.
import bpy, bmesh, math, sys
from mathutils import Vector, kdtree

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/hero.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def G(x, y, z):
    """game coordinates (x left, y up, z forward) -> Blender (x, -z, y): glTF export turns it back."""
    return Vector((x, -z, y))


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.7, metal=0.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    MATS[name] = m
    return m


M = {
    'skin': ('skin', 0xc28c60, 0.55), 'lips': ('lips', 0x9a5c46, 0.5), 'eye': ('eye', 0xece6dc, 0.25),
    'iris': ('iris', 0x1a110c, 0.15), 'hair': ('hair', 0x16100c, 0.72), 'fade': ('fade', 0x342820, 0.9),
    'beard': ('beard', 0x30231a, 0.97), 'brow': ('brow', 0x1e150f, 0.9),
    'leather': ('leather', 0x1b1b1f, 0.3), 'leatherDark': ('leatherDark', 0x111113, 0.35),
    'zip': ('zip', 0xc9cdd3, 0.22, 1.0), 'gold': ('gold', 0xdcae42, 0.22, 1.0),
    'tee': ('tee', 0xf2f1ec, 0.9), 'jeans': ('jeans', 0x40444c, 0.92), 'jeansDark': ('jeansDark', 0x30333a, 0.92),
    'boot': ('boot', 0x18181b, 0.42), 'sole': ('sole', 0x2c2c2e, 0.9), 'lace': ('lace', 0x252527, 0.8),
}


def vc_material(key):
    """a material whose base colour is the mesh's vertex colours (the glTF exporter then writes COLOR_0)"""
    name = key + 'VC'
    if name in MATS:
        return MATS[name]
    base = material(key)
    m = base.copy(); m.name = name
    nt = m.node_tree
    attr = nt.nodes.new('ShaderNodeVertexColor')
    attr.layer_name = 'Color'
    nt.links.new(attr.outputs['Color'], nt.nodes.get('Principled BSDF').inputs['Base Color'])
    MATS[name] = m
    return m


def material(key):
    a = M[key]
    return mat(a[0], a[1], a[2], a[3] if len(a) > 3 else 0.0)


def make(name, verts, faces, key, subdiv=2, solid=0.0, smooth=True, uv=None, colors=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata([G(*v) for v in verts], [], faces)
    me.validate()
    if uv:
        layer = me.uv_layers.new(name='UVMap')
        for poly in me.polygons:
            for li in poly.loop_indices:
                layer.data[li].uv = uv(verts[me.loops[li].vertex_index])
    if colors:
        ca = me.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
        for i, c in enumerate(colors):
            ca.data[i].color = (c[0], c[1], c[2], 1.0)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    ob.data.materials.append(vc_material(key) if colors else material(key))
    for p in me.polygons:
        p.use_smooth = smooth
    if solid:
        s = ob.modifiers.new('solid', 'SOLIDIFY')
        s.thickness = solid
        s.offset = 1.0
    if subdiv:
        s = ob.modifiers.new('subd', 'SUBSURF')
        s.levels = subdiv
        s.render_levels = subdiv
    return ob


# ------------------------------------------------------------------------------------------------ builders

def loft(name, rings, key, closed=True, cap0=False, cap1=False, **kw):
    """rings: lists of points with the same count; faces between neighbours (wrapping if closed)."""
    n = len(rings[0])
    verts = [p for r in rings for p in r]
    faces = []
    span = n if closed else n - 1
    for a in range(len(rings) - 1):
        for k in range(span):
            k2 = (k + 1) % n
            faces.append((a * n + k, a * n + k2, (a + 1) * n + k2, (a + 1) * n + k))
    if cap0:
        c = len(verts); verts.append(tuple(sum(p[i] for p in rings[0]) / n for i in range(3)))
        for k in range(span):
            faces.append((c, (k + 1) % n, k))
    if cap1:
        c = len(verts); verts.append(tuple(sum(p[i] for p in rings[-1]) / n for i in range(3)))
        base = (len(rings) - 1) * n
        for k in range(span):
            faces.append((c, base + k, base + (k + 1) % n))
    return make(name, verts, faces, key, **kw)


def sring(y, a, b, n=28, e=2.4, cx=0.0, cz=0.0, t0=0.0, t1=2 * math.pi, closed=True):
    """a superellipse ring at height y: half-width a (x), half-depth b (z); t=0 is the front (+z)."""
    pts = []
    for k in range(n):
        t = t0 + (t1 - t0) * k / (n if closed else n - 1)
        s, c = math.sin(t), math.cos(t)
        x = cx + a * math.copysign(abs(s) ** (2 / e), s)
        z = cz + b * math.copysign(abs(c) ** (2 / e), c)
        pts.append((x, y, z))
    return pts


def tube(name, path, radii, key, n=12, cap0=True, cap1=True, **kw):
    """a tube along `path` (game points) with elliptical sections radii[i] = r or (rx, rz) around its axis."""
    rings = []
    for i, p in enumerate(path):
        p = Vector(p)
        d = (Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])).normalized()
        ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
        u = d.cross(ref).normalized()
        v = d.cross(u).normalized()
        r = radii[i]
        ru, rv = (r, r) if isinstance(r, (int, float)) else r
        rings.append([tuple(p + u * (ru * math.cos(2 * math.pi * k / n)) + v * (rv * math.sin(2 * math.pi * k / n))) for k in range(n)])
    return loft(name, rings, key, cap0=cap0, cap1=cap1, **kw)


def ellipsoid(name, c, r, key, seg=16, rings=10, **kw):
    verts, faces = [], []
    for j in range(rings + 1):
        th = math.pi * j / rings
        for k in range(seg):
            ph = 2 * math.pi * k / seg
            verts.append((c[0] + r[0] * math.sin(th) * math.sin(ph), c[1] + r[1] * math.cos(th), c[2] + r[2] * math.sin(th) * math.cos(ph)))
    for j in range(rings):
        for k in range(seg):
            k2 = (k + 1) % seg
            faces.append((j * seg + k, j * seg + k2, (j + 1) * seg + k2, (j + 1) * seg + k))
    ob = make(name, verts, faces, key, **kw)
    return ob


def slab(name, poly, key, z_of, thick=0.006, subdiv=1):
    """a flat piece from a 2D outline (x, y) lying on a surface z = z_of(x, y)."""
    verts = [(x, y, z_of(x, y)) for x, y in poly]
    return make(name, verts, [tuple(range(len(verts)))], key, subdiv=subdiv, solid=thick)


def bar(name, a, b, w, h, key, subdiv=0):
    """a thin box from point a to point b (zips, seams, laces)."""
    a, b = Vector(a), Vector(b)
    d = (b - a); L = d.length; d.normalize()
    ref = Vector((0, 0, 1)) if abs(d.z) < 0.9 else Vector((1, 0, 0))
    u = d.cross(ref).normalized() * (w / 2)
    v = d.cross(u).normalized() * (h / 2)
    corners = [a + s1 * u + s2 * v for s1, s2 in ((-1, -1), (1, -1), (1, 1), (-1, 1))]
    verts = [tuple(c) for c in corners] + [tuple(c + d * L) for c in corners]
    faces = [(0, 1, 2, 3), (7, 6, 5, 4), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
    return make(name, verts, faces, key, subdiv=subdiv, smooth=False)


def torus(name, c, R, r, key, tilt=0.0, sx=1.0, sz=1.0, seg=32, rseg=8, axis='y'):
    verts, faces = [], []
    for i in range(seg):
        a = 2 * math.pi * i / seg
        for j in range(rseg):
            b = 2 * math.pi * j / rseg
            x = (R + r * math.cos(b)) * math.cos(a) * sx
            z = (R + r * math.cos(b)) * math.sin(a) * sz
            y = r * math.sin(b)
            if axis == 'x':
                x, y = y, x
            if tilt:
                y, z = y * math.cos(tilt) - z * math.sin(tilt), y * math.sin(tilt) + z * math.cos(tilt)
            verts.append((c[0] + x, c[1] + y, c[2] + z))
    for i in range(seg):
        for j in range(rseg):
            i2, j2 = (i + 1) % seg, (j + 1) % rseg
            faces.append((i * rseg + j, i2 * rseg + j, i2 * rseg + j2, i * rseg + j2))
    return make(name, verts, faces, key, subdiv=0)


def smooth(t0, t1, x):
    t = max(0.0, min(1.0, (x - t0) / (t1 - t0)))
    return t * t * (3 - 2 * t)


# ------------------------------------------------------------------------------------------------ head

HC = (0.0, 1.69, 0.004)      # head centre (game)
# the head as stacked horizontal sections: y, half-width, front depth, back depth (from the centre line z = HC.z)
HEAD = [
    (1.572, 0.024, 0.07, -0.02), (1.58, 0.042, 0.088, 0.0), (1.592, 0.056, 0.094, 0.03), (1.608, 0.066, 0.097, 0.058),
    (1.628, 0.072, 0.099, 0.072), (1.65, 0.075, 0.1, 0.082), (1.672, 0.077, 0.099, 0.089), (1.692, 0.078, 0.096, 0.094),
    (1.712, 0.079, 0.097, 0.098), (1.732, 0.079, 0.095, 0.1), (1.752, 0.077, 0.089, 0.099), (1.772, 0.071, 0.077, 0.092),
    (1.788, 0.06, 0.06, 0.076), (1.8, 0.042, 0.038, 0.05), (1.807, 0.02, 0.016, 0.024), (1.809, 0.002, 0.002, 0.002),
]


def head_dims(y):
    if y <= HEAD[0][0]:
        return HEAD[0][1:]
    for r0, r1 in zip(HEAD, HEAD[1:]):
        if r0[0] <= y <= r1[0]:
            t = (y - r0[0]) / (r1[0] - r0[0])
            t = t * t * (3 - 2 * t) * 0.35 + t * 0.65
            return tuple(r0[i] + (r1[i] - r0[i]) * t for i in (1, 2, 3))
    return HEAD[-1][1:]


def face_offset(x, y, z):
    """local sculpting on top of the sections: eye sockets, brow ridge, cheekbones, a mouth mound."""
    dz = dx = 0.0
    front = smooth(0.03, 0.08, z - HC[2])
    for sx in (-1, 1):
        dz -= 0.008 * math.exp(-(((x - sx * 0.032) / 0.017) ** 2 + ((y - 1.693) / 0.011) ** 2)) * front
        dx += sx * 0.005 * math.exp(-(((x - sx * 0.064) / 0.016) ** 2 + ((y - 1.672) / 0.016) ** 2)) * smooth(0.0, 0.06, z - HC[2])
    dz += 0.004 * math.exp(-((y - 1.712) / 0.007) ** 2) * front * (1 - smooth(0.03, 0.06, abs(x)))
    dz += 0.004 * math.exp(-((x / 0.03) ** 2 + ((y - 1.618) / 0.014) ** 2)) * front
    return dx, dz


def head_surface(y, t):
    """point on the head at height y, angle t (0 = front, +x = the head's left)."""
    a, bf, bb = head_dims(y)
    s, c = math.sin(t), math.cos(t)
    e = 2.7 if c > 0 else 2.25
    x = a * math.copysign(abs(s) ** (2 / e), s)
    z = HC[2] + (bf if c > 0 else bb) * math.copysign(abs(c) ** (2 / e), c)
    dx, dz = face_offset(x, y, z)
    return (x + dx, y, z + dz)


def face_z(x, y):
    """the front surface's z at (x, y): for laying features on the face."""
    lo, hi = 0.0, math.pi / 2
    for _ in range(30):
        mid = (lo + hi) / 2
        if head_surface(y, mid)[0] < abs(x):
            lo = mid
        else:
            hi = mid
    return head_surface(y, lo)[2]


def head_grid(rows=56, seg=64):
    ys = [HEAD[0][0] + (HEAD[-1][0] - HEAD[0][0]) * (j / rows) for j in range(rows + 1)]
    return [[head_surface(y, 2 * math.pi * k / seg) for k in range(seg)] for y in ys]


def head_mesh(name, key, keep=None, offset=0.0, subdiv=1, cap=True, res=(56, 64), color=None, edge_ok=None):
    """the head, or a shell of it. keep(p): is p inside the shell. offset(p): metres outward from the head.
    color(p, edge): linear rgb, edge = metres from the shell's border (0 on it).

    A shell keeps every grid quad that touches its region, and moves each corner that lies outside onto the
    region's contour (by bisecting the grid edge to an inside neighbour), so the border follows the mask as a
    smooth curve instead of stepping along the grid."""
    rows, seg = res
    ys = [HEAD[0][0] + (HEAD[-1][0] - HEAD[0][0]) * (j / rows) for j in range(rows + 1)]
    ts = [2 * math.pi * k / seg for k in range(seg)]
    R = rows + 1
    P = [[head_surface(ys[j], ts[k]) for k in range(seg)] for j in range(R)]
    inside = [[(keep(P[j][k]) if keep else True) for k in range(seg)] for j in range(R)]

    def surf(j, k, j2, k2, f):
        y = ys[j] + (ys[j2] - ys[j]) * f
        t0, t1 = ts[k % seg], ts[k2 % seg]
        if t1 - t0 > math.pi: t1 -= 2 * math.pi
        if t0 - t1 > math.pi: t1 += 2 * math.pi
        return head_surface(y, t0 + (t1 - t0) * f)

    def snapped(j, k):
        """an outside corner moved onto the contour: the mean of the crossings toward its inside neighbours"""
        hits = []
        for dj, dk in ((1, 0), (-1, 0), (0, 1), (0, -1), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            j2, k2 = j + dj, (k + dk) % seg
            if not (0 <= j2 < R) or not inside[j2][k2]:
                continue
            lo, hi = 0.0, 1.0          # lo: outside, hi: inside
            for _ in range(14):
                mid = (lo + hi) / 2
                if keep(surf(j, k, j2, k + dk, mid)):
                    hi = mid
                else:
                    lo = mid
            hits.append((surf(j, k, j2, k + dk, hi), 1.0 if dj == 0 or dk == 0 else 0.5))
        if not hits:
            return P[j][k]
        w = sum(h[1] for h in hits)
        return tuple(sum(h[0][i] * h[1] for h in hits) / w for i in range(3))

    # distance in metres from the border (the snapped contour), for the colour ramps; edge_ok(p) picks which
    # parts of the border feather (a border tucked under another shell should not)
    tree = None
    if keep and color:
        pts = []
        for j in range(R):
            for k in range(seg):
                if inside[j][k]:
                    continue
                if any(0 <= j + dj < R and inside[j + dj][(k + dk) % seg]
                       for dj, dk in ((1, 0), (-1, 0), (0, 1), (0, -1))):
                    q = snapped(j, k)
                    if not edge_ok or edge_ok(q):
                        pts.append(q)
        if pts:
            tree = kdtree.KDTree(len(pts))
            for i, q in enumerate(pts):
                tree.insert(q, i)
            tree.balance()

    def edge(p):
        return tree.find(p)[2] if tree else 1.0

    def place(p):
        o = offset(p) if callable(offset) else offset
        if not o:
            return p
        n = Vector((p[0], (p[1] - HC[1]) * 0.6, p[2] - HC[2])).normalized()
        return (p[0] + n.x * o, p[1] + n.y * o, p[2] + n.z * o)

    verts, cols, faces, index = [], [], [], {}

    def vi(j, k):
        k %= seg
        if (j, k) not in index:
            index[(j, k)] = len(verts)
            p = P[j][k] if inside[j][k] else snapped(j, k)
            verts.append(place(p))
            if color:
                cols.append(color(p, 0.0 if not inside[j][k] else edge(p)))
        return index[(j, k)]
    for j in range(R - 1):
        for k in range(seg):
            c = [inside[j][k], inside[j][(k + 1) % seg], inside[j + 1][(k + 1) % seg], inside[j + 1][k]]
            if keep and not any(c):
                continue
            faces.append((vi(j, k), vi(j + 1, k), vi(j + 1, k + 1), vi(j, k + 1)))
    if cap and not keep:
        c = len(verts); verts.append((0.0, HEAD[0][0] - 0.004, HC[2] + 0.02))
        if color:
            cols.append(color(verts[-1], 1.0))
        for k in range(seg):
            faces.append((c, vi(0, k), vi(0, k + 1)))
    return make(name, verts, faces, key, subdiv=subdiv, colors=cols if color else None)


def build_head():
    head_mesh('head__skin', 'skin', subdiv=1)
    rel = lambda p: (p[0], p[1] - HC[1], p[2] - HC[2])

    # undercut: a long swept-back top, thick at the front; the sides and back clipped short
    def top_line(x, z):
        """the top hair's lower edge: low at the front corners, high over the temples, mid at the back"""
        return 1.748 + 0.016 * smooth(0.035, 0.07, abs(x)) - 0.004 * smooth(0.0, -0.08, z) + 0.006 * smooth(0.06, 0.1, z)
    def hair_keep(p):
        return p[1] > top_line(p[0], p[2] - HC[2]) - 0.002
    def hair_off(p):
        x, y, z = rel(p)
        ramp = smooth(top_line(p[0], z) - 0.002, top_line(p[0], z) + 0.022, p[1])
        front = smooth(-0.06, 0.09, z)
        return 0.0015 + ramp * (0.009 + 0.026 * front * (1 - 0.55 * smooth(0.03, 0.075, abs(x))))
    head_mesh('head__hair', 'hair', keep=hair_keep, offset=hair_off, subdiv=1, res=(110, 128))
    # the fade: dark under the top hair, thinning to skin toward the ears and the nape; every border feathered
    SKIN, SKIN_SH = srgb(0xc28c60), srgb(0xa7744f)
    lerp3 = lambda a, b, t: tuple(a[i] + (b[i] - a[i]) * t for i in range(3))
    def fade_keep(p):
        x, y, z = rel(p)
        bottom = 1.606 + 0.03 * smooth(0.02, 0.075, abs(x)) * smooth(-0.06, 0.0, z)
        face = z > 0.028 + 0.026 * smooth(1.655, 1.735, p[1])
        ear = abs(x) > 0.045 and ((p[1] - 1.683) / 0.036) ** 2 + ((z + 0.004) / 0.03) ** 2 < 1
        return bottom < p[1] < top_line(p[0], z) + 0.004 and not face and not ear
    def fade_color(p, e):
        dark = srgb(0x2a2019)
        c = lerp3(SKIN_SH, dark, smooth(1.62, 1.712, p[1]) ** 0.8)
        return lerp3(SKIN, c, smooth(0.0, 0.014, e))
    head_mesh('head__fade', 'fade', keep=fade_keep, offset=0.0016, subdiv=1, res=(110, 128), color=fade_color,
              edge_ok=lambda q: q[1] < top_line(q[0], rel(q)[2]) - 0.002)

    # short beard: up the jaw to the sideburns, round the chin; the upper lip and the cheeks stay clear
    def beard_keep(p):
        x, y, z = rel(p)
        ax = abs(x)
        line = 1.598 + 0.05 * smooth(0.02, 0.066, ax) + 0.03 * smooth(0.062, 0.08, ax)
        mouth = (x / 0.033) ** 2 + ((p[1] - 1.616) / 0.0135) ** 2 < 1 and z > 0.05
        return p[1] < line and z > -0.045 + 0.02 * smooth(1.6, 1.68, p[1]) and not mouth
    def beard_color(p, e):
        return lerp3(SKIN_SH, srgb(0x2e2219), smooth(0.0, 0.011, e))
    head_mesh('head__beard', 'beard', keep=beard_keep, offset=0.0022, subdiv=1, res=(110, 128), color=beard_color)
    fz = face_z
    tube('head__goatee', [(0, 1.603, fz(0, 1.603) + 0.002), (0, 1.59, fz(0, 1.59) + 0.004), (0, 1.578, fz(0, 1.578) + 0.002)],
         [(0.014, 0.004), (0.017, 0.006), (0.013, 0.004)], 'beard', n=10, subdiv=2)
    tube('head__moustache', [(-0.03, 1.617, fz(0.03, 1.617)), (-0.014, 1.628, fz(0.014, 1.628) + 0.002), (0.014, 1.628, fz(0.014, 1.628) + 0.002), (0.03, 1.617, fz(0.03, 1.617))],
         [0.0028, 0.0036, 0.0036, 0.0028], 'beard', n=8, subdiv=1)
    # nose: bridge out of the brow, a broad tip and wings
    tube('head__nose', [(0, 1.708, fz(0, 1.708) - 0.002), (0, 1.688, fz(0, 1.688) + 0.007), (0, 1.668, fz(0, 1.668) + 0.017), (0, 1.656, fz(0, 1.656) + 0.017), (0, 1.649, fz(0, 1.649) + 0.004)],
         [(0.007, 0.006), (0.008, 0.007), (0.012, 0.01), (0.014, 0.011), (0.01, 0.006)], 'skin', n=10, subdiv=2)
    tube('head__lips', [(-0.025, 1.614, fz(0.025, 1.614) - 0.001), (0, 1.612, fz(0, 1.612) + 0.002), (0.025, 1.614, fz(0.025, 1.614) - 0.001)],
         [(0.0025, 0.0032), (0.0034, 0.0042), (0.0025, 0.0032)], 'lips', n=8, subdiv=1)
    for sx in (-1, 1):
        ellipsoid(f'head__wing{sx}', (sx * 0.0135, 1.655, fz(0.0135, 1.655) + 0.006), (0.008, 0.0065, 0.007), 'skin', seg=10, rings=6, subdiv=1)
        ez = fz(0.032, 1.693)
        ellipsoid(f'head__eye{sx}', (sx * 0.032, 1.693, ez - 0.006), (0.012, 0.0075, 0.009), 'eye', seg=12, rings=8, subdiv=1)
        ellipsoid(f'head__iris{sx}', (sx * 0.031, 1.6925, ez + 0.0022), (0.0052, 0.0052, 0.0016), 'iris', seg=10, rings=6, subdiv=0)
        tube(f'head__lid{sx}', [(sx * 0.019, 1.697, fz(0.019, 1.697) - 0.001), (sx * 0.032, 1.6995, ez + 0.002), (sx * 0.045, 1.696, fz(0.045, 1.696) - 0.001)],
             [0.0032, 0.0042, 0.0032], 'skin', n=8, subdiv=1)
        tube(f'head__brow{sx}', [(sx * 0.013, 1.711, fz(0.013, 1.711) + 0.002), (sx * 0.031, 1.715, fz(0.031, 1.715) + 0.002), (sx * 0.052, 1.711, fz(0.052, 1.711))],
             [(0.0045, 0.0022), (0.0052, 0.0024), (0.003, 0.0018)], 'brow', n=8, subdiv=1)
        a, _, _ = head_dims(1.68)
        ellipsoid(f'head__ear{sx}', (sx * (a + 0.004), 1.682, -0.006), (0.009, 0.028, 0.019), 'skin', seg=12, rings=8, subdiv=1)
    tube('neck__skin', [(0, 1.43, -0.014), (0, 1.52, -0.012), (0, 1.585, -0.006), (0, 1.62, -0.004)], [(0.066, 0.06), (0.063, 0.058), (0.06, 0.056), (0.055, 0.05)], 'skin', n=16, subdiv=2)


# ------------------------------------------------------------------------------------------------ torso: tee and jacket

JACKET = [   # y, half-width, half-depth, front opening (radians each side of the front)
    (0.975, 0.19, 0.13, 0.36), (1.03, 0.188, 0.128, 0.33), (1.12, 0.184, 0.126, 0.32), (1.22, 0.192, 0.13, 0.36),
    (1.31, 0.206, 0.135, 0.42), (1.39, 0.216, 0.134, 0.52), (1.445, 0.214, 0.122, 0.66), (1.49, 0.17, 0.098, 0.8),
    (1.525, 0.098, 0.078, 0.95), (1.548, 0.078, 0.07, 1.0),
]


def jacket_z(x, y):
    """the jacket's front surface height at (x, y), for laying lapels and zips on it."""
    for (y0, a0, b0, _), (y1, a1, b1, _) in zip(JACKET, JACKET[1:]):
        if y0 <= y <= y1:
            t = (y - y0) / (y1 - y0)
            a, b = a0 + (a1 - a0) * t, b0 + (b1 - b0) * t
            u = min(abs(x) / a, 0.999)
            return b * (1 - u ** 2.4) ** (1 / 2.4)
    return 0.12


def build_torso():
    # the tee: closed, a little inside the jacket, a round neck; its front carries the print (UVs over the chest)
    tee = [(0.94, 0.178, 0.118), (1.0, 0.176, 0.117), (1.12, 0.172, 0.116), (1.22, 0.18, 0.12), (1.31, 0.192, 0.124),
           (1.39, 0.2, 0.124), (1.44, 0.196, 0.112), (1.485, 0.15, 0.09), (1.51, 0.07, 0.064)]
    rings = [sring(y, a, b, n=32, e=2.3) for y, a, b in tee]
    def tee_uv(p):
        x, y, z = p
        if z < 0.03:
            return (0.02, 0.02)
        return (0.5 + x / 0.3, (y - 1.02) / 0.42)
    loft('torso__tee', rings, 'tee', subdiv=2, uv=tee_uv)
    # the jacket: an open front (an arc, not a ring), thick leather
    rings = []
    for y, a, b, g in JACKET:
        rings.append(sring(y, a, b, n=30, e=2.5, t0=g, t1=2 * math.pi - g, closed=False))
    loft('torso__jacket', rings, 'leather', closed=False, subdiv=2, solid=0.011)
    # waist belt and the hem
    belt = [sring(y, 0.195, 0.134, n=30, e=2.5, t0=0.38, t1=2 * math.pi - 0.38, closed=False) for y in (0.985, 1.035)]
    loft('torso__belt', belt, 'leather', closed=False, subdiv=1, solid=0.008)
    bar('torso__buckle', (0.2, 1.0, 0.03), (0.2, 1.022, 0.03), 0.028, 0.012, 'zip')
    # lapels: wide, notched, folded back onto the chest
    for sx in (1, -1):
        poly = [(0.062, 1.505), (0.12, 1.47), (0.158, 1.445), (0.142, 1.41), (0.152, 1.385), (0.098, 1.28), (0.078, 1.265), (0.07, 1.35)]
        slab(f'torso__lapel{sx}', [(sx * x, y) for x, y in (poly if sx > 0 else poly[::-1])], 'leatherDark', lambda x, y: jacket_z(x, y) + 0.008, thick=0.007)
        # snap studs on the lapel points, epaulettes with a stud, side pocket zips
        ellipsoid(f'torso__stud{sx}', (sx * 0.146, 1.418, jacket_z(0.146, 1.418) + 0.016), (0.006, 0.006, 0.004), 'zip', seg=8, rings=5, subdiv=0)
        bar(f'torso__epaulette{sx}', (sx * 0.08, 1.505, 0.0), (sx * 0.2, 1.47, 0.0), 0.04, 0.012, 'leather', subdiv=1)
        ellipsoid(f'torso__estud{sx}', (sx * 0.095, 1.508, 0.0), (0.006, 0.004, 0.006), 'zip', seg=8, rings=5, subdiv=0)
        bar(f'torso__pocket{sx}', (sx * 0.15, 1.17, jacket_z(0.15, 1.17) + 0.009), (sx * 0.16, 1.07, jacket_z(0.16, 1.07) + 0.009), 0.005, 0.004, 'zip')
    # the asymmetric main zip down the left panel's edge, and the chest pocket zip
    zp = []
    for k in range(12):
        y = 1.43 - k * 0.04
        _, _, _, g = min(JACKET, key=lambda r: abs(r[0] - y))
        a = [r for r in JACKET if r[0] <= y][-1]
        x = a[1] * abs(math.sin(g)) ** (2 / 2.5) + 0.004
        zp.append((x, y, jacket_z(x, y) + 0.01))
    tube('torso__zip', zp, [0.0035] * len(zp), 'zip', n=6, subdiv=0)
    bar('torso__chestzip', (0.105, 1.335, jacket_z(0.105, 1.335) + 0.009), (0.165, 1.39, jacket_z(0.165, 1.39) + 0.009), 0.005, 0.004, 'zip')
    # back: a yoke seam across the shoulders and two side panels
    bar('torso__yoke', (-0.19, 1.38, -0.137), (0.19, 1.38, -0.137), 0.006, 0.004, 'leatherDark')
    for sx in (1, -1):
        bar(f'torso__panel{sx}', (sx * 0.12, 1.38, -0.137), (sx * 0.135, 1.04, -0.134), 0.006, 0.004, 'leatherDark')
    # collar: a stand-up band at the back of the neck, folded
    col = [sring(y, a, b, n=24, e=2.2, cz=-0.01, t0=1.1, t1=2 * math.pi - 1.1, closed=False) for y, a, b in ((1.53, 0.088, 0.078), (1.575, 0.084, 0.072))]
    loft('torso__collar', col, 'leather', closed=False, subdiv=2, solid=0.008)
    # gold chain over the tee at the collarbones
    torus('torso__chain', (0, 1.452, 0.03), 0.07, 0.0042, 'gold', tilt=0.62, sx=1.0, sz=1.25, seg=40, rseg=6)


# ------------------------------------------------------------------------------------------------ arms and hands

def build_arms():
    for sx, s in ((1, 'L'), (-1, 'R')):
        # sleeve: shoulder cap into the torso, slightly bent at the elbow, a zipped cuff
        path = [(sx * 0.185, 1.445, -0.005), (sx * 0.21, 1.405, -0.004), (sx * 0.218, 1.33, -0.004), (sx * 0.224, 1.22, -0.006),
                (sx * 0.228, 1.15, -0.008), (sx * 0.232, 1.06, 0.0), (sx * 0.236, 0.96, 0.006), (sx * 0.238, 0.905, 0.008)]
        radii = [(0.056, 0.06), (0.068, 0.07), (0.064, 0.066), (0.058, 0.06), (0.054, 0.056), (0.052, 0.054), (0.049, 0.05), (0.048, 0.049)]
        tube(f'arm{s}__sleeve', path, radii, 'leather', n=14, cap0=True, cap1=False, subdiv=2)
        bar(f'arm{s}__cuffzip', (sx * 0.252, 0.97, -0.04), (sx * 0.247, 0.915, -0.043), 0.004, 0.004, 'zip')
        # hand: palm facing the thigh, fingers relaxed and a little curled, thumb forward
        hx = sx * 0.243
        tube(f'hand{s}__palm', [(hx, 0.905, 0.006), (hx, 0.86, 0.008), (hx, 0.815, 0.01)], [(0.021, 0.046), (0.023, 0.05), (0.02, 0.048)], 'skin', n=12, subdiv=2)
        for k, (dz, ln) in enumerate(((0.034, 0.08), (0.013, 0.09), (-0.008, 0.086), (-0.028, 0.072))):
            y0 = 0.81
            pts = [(hx - sx * 0.002, y0, 0.012 + dz), (hx - sx * 0.006, y0 - ln * 0.45, 0.016 + dz), (hx - sx * 0.014, y0 - ln * 0.85, 0.022 + dz), (hx - sx * 0.02, y0 - ln, 0.026 + dz)]
            tube(f'hand{s}__finger{k}', pts, [0.0112, 0.0104, 0.0092, 0.0072], 'skin', n=8, subdiv=1)
        tube(f'hand{s}__thumb', [(hx - sx * 0.008, 0.875, 0.04), (hx - sx * 0.016, 0.845, 0.058), (hx - sx * 0.022, 0.818, 0.066)], [0.0138, 0.012, 0.0102], 'skin', n=8, subdiv=1)
    # the gold watch on the left wrist
    torus('handL__watch', (0.238, 0.917, 0.007), 0.05, 0.009, 'gold', seg=28, rseg=8)
    bar('handL__watchface', (0.287, 0.917, -0.012), (0.287, 0.917, 0.026), 0.012, 0.036, 'gold')


# ------------------------------------------------------------------------------------------------ legs and boots

def build_legs():
    # jeans: a seat block and two straight legs over the boot tops
    seat = [sring(y, a, b, n=26, e=2.6, cz=-0.005) for y, a, b in ((0.84, 0.17, 0.11), (0.9, 0.18, 0.118), (0.98, 0.176, 0.118), (1.05, 0.168, 0.115))]
    loft('legs__seat', seat, 'jeans', cap0=True, cap1=True, subdiv=2)
    for sx, s in ((1, 'L'), (-1, 'R')):
        path = [(sx * 0.095, 0.95, 0.0), (sx * 0.097, 0.8, 0.004), (sx * 0.099, 0.64, 0.006), (sx * 0.1, 0.5, 0.01), (sx * 0.1, 0.36, 0.004),
                (sx * 0.1, 0.22, 0.0), (sx * 0.1, 0.13, 0.002)]
        radii = [(0.09, 0.098), (0.082, 0.086), (0.072, 0.075), (0.064, 0.066), (0.063, 0.064), (0.063, 0.064), (0.066, 0.068)]
        tube(f'legs{s}__jeans', path, radii, 'jeans', n=16, cap0=True, cap1=False, subdiv=2)
        # outer seam and the back pocket
        slab(f'legs{s}__pocket', [(sx * x, y) for x, y in ((0.035, 0.96), (0.15, 0.96), (0.145, 0.86), (0.092, 0.84), (0.04, 0.86))][::sx],
             'jeansDark', lambda x, y: -0.121, thick=0.003, subdiv=0)
        # boot: a rounded toe box and heel on a thick sole, the shaft under the jeans, laces up the front
        bx = sx * 0.1
        rings = []
        for z, w, h, top in ((-0.1, 0.05, 0.11, 0.0), (-0.07, 0.056, 0.115, 0.0), (0.0, 0.056, 0.11, 0.0), (0.06, 0.058, 0.09, 0.0),
                             (0.12, 0.058, 0.068, 0.0), (0.16, 0.052, 0.056, 0.0), (0.185, 0.04, 0.046, 0.0)):
            ring = []
            for k in range(20):
                t = 2 * math.pi * k / 20
                ring.append((bx + w * math.copysign(abs(math.sin(t)) ** 0.8, math.sin(t)), 0.022 + h / 2 + (h / 2) * math.copysign(abs(math.cos(t)) ** 0.8, math.cos(t)), z + 0.03))
            rings.append(ring)
        loft(f'feet{s}__boot', rings, 'boot', cap0=True, cap1=True, subdiv=2)
        tube(f'feet{s}__shaft', [(bx, 0.1, -0.012), (bx, 0.2, -0.008)], [(0.06, 0.064), (0.058, 0.062)], 'boot', n=14, subdiv=1)
        sole = [sring(0.0, 0.062, 0.15, n=24, e=3.0, cx=bx, cz=0.06), sring(0.026, 0.064, 0.152, n=24, e=3.0, cx=bx, cz=0.06)]
        loft(f'feet{s}__sole', sole, 'sole', cap0=True, cap1=True, subdiv=1)
        for k in range(4):
            z = 0.045 + k * 0.03
            y = 0.128 - k * 0.016
            bar(f'feet{s}__lace{k}', (bx - 0.02, y, z), (bx + 0.02, y, z), 0.006, 0.004, 'lace')


build_head()
build_torso()
build_arms()
build_legs()

# every face out: three.js culls back faces (Blender's viewport and renders don't, so flipped shells hide there)
def face_out(ob, centre):
    bm = bmesh.new(); bm.from_mesh(ob.data)
    bm.normal_update()
    flip = [f for f in bm.faces if f.normal.dot(f.calc_center_median() - centre) < 0]
    if flip:
        bmesh.ops.reverse_faces(bm, faces=flip)
    bm.to_mesh(ob.data); bm.free()


for ob in scene.objects:
    if ob.type != 'MESH':
        continue
    n = ob.name
    if n.startswith('head__') and not any(k in n for k in ('eye', 'iris', 'ear', 'wing', 'lid', 'brow', 'nose', 'lips', 'goatee', 'moustache')):
        face_out(ob, G(*HC))                          # the head and its shells: away from the head's centre
    else:
        bm = bmesh.new(); bm.from_mesh(ob.data)
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(ob.data); bm.free()

if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', export_apply=True, export_yup=True, export_materials='EXPORT', export_texcoords=True, export_normals=True)
print('HERO OK', len(scene.objects), 'objects ->', OUT)
