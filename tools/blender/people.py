# Police officers and passers-by for the streets, made from the hero (tools/blender/hero.blend, built by hero.py)
# by stripping his jacket, beard and jewellery and dressing what is left. One GLB per character:
#
#   police         a patrol officer: navy uniform, high-vis vest with reflective bands and POLICE on the back,
#                  peaked cap with a badge, duty belt with holster and a radio on the chest
#   office         a man in a charcoal suit, white shirt and tie, black shoes
#   student        a young man in a hoodie, jeans, white sneakers and a backpack
#   elder          an older man in a quilted hiking jacket, cap and beige trousers, grey hair
#   woman_coat     a woman in a belted long coat, long hair, ankle boots and a shoulder bag
#   woman_casual   a woman in a knit sweater and wide jeans, a ponytail, sneakers and a cross-body bag
#
# Run headless, once per character:
#   /Applications/Blender.app/Contents/MacOS/Blender -b tools/blender/hero.blend -P tools/blender/people.py -- \
#       <character> src/public/models/people/<character>.glb [out.blend]
#
# Objects keep the hero's "<rig group>__<part>" names, so the game skins them to its own skeleton the same way.
# Materials are named for what the game may recolour per person: "top", "outer", "bottom", "shoes", "bag",
# "hat" (and "<class>_<shade>" for darker or lighter parts of the same garment); anything else keeps its colour.
# The heavy head meshes are decimated and subdivision is lowered so a person is ~10k triangles.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
WHO = argv[0] if argv else 'police'
OUT = argv[1] if len(argv) > 1 else f'/tmp/{WHO}.glb'
BLEND = argv[2] if len(argv) > 2 else None
scene = bpy.context.scene
O = bpy.data.objects


# ------------------------------------------------------------------------------------------------ helpers
def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


def mat(name, hexc, rough=0.8, metal=0.0):
    m = bpy.data.materials.get(name)
    if m is None:
        m = bpy.data.materials.new(name)
        m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    return m


def set_mat(names, m):
    for n in names if isinstance(names, (list, tuple)) else [names]:
        if n in O:
            O[n].data.materials.clear()
            O[n].data.materials.append(m)


def kill(*names):
    for n in names:
        if n in O:
            bpy.data.objects.remove(O[n], do_unlink=True)


def kill_prefix(prefix, keep=()):
    kill(*[n for n in list(O.keys()) if n.startswith(prefix) and n not in keep])


def link(name, me, m=None):
    if m is not None:
        me.materials.clear()
        me.materials.append(m)
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    return ob


def mesh(name, verts, faces, m, smooth=True, subdiv=0):
    me = bpy.data.meshes.new(name)
    me.from_pydata([Vector(v) for v in verts], [], faces)
    me.validate()
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    ob = link(name, me, m)
    if subdiv:
        ob.modifiers.new('sub', 'SUBSURF').levels = subdiv
    return ob


def world_verts(ob, evaluated=False):
    if evaluated:
        dg = bpy.context.evaluated_depsgraph_get()
        e = ob.evaluated_get(dg); me = e.to_mesh()
        vs = [ob.matrix_world @ v.co for v in me.vertices]
        e.to_mesh_clear()
        return vs
    return [ob.matrix_world @ v.co for v in ob.data.vertices]


def baked(ob):
    """a world-space copy of ob's evaluated mesh (modifiers applied) as a bmesh"""
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    me.transform(ob.matrix_world)
    bm = bmesh.new(); bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return bm


def from_bm(name, bm, m, smooth=True):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me); bm.free()
    for p in me.polygons:
        p.use_smooth = smooth
    return link(name, me, m)


def deform(names, fn):
    """move every vertex of the named objects (world space, before modifiers) with fn(Vector) -> Vector"""
    for n in names:
        ob = O.get(n)
        if not ob:
            continue
        mw, mi = ob.matrix_world, ob.matrix_world.inverted()
        for v in ob.data.vertices:
            v.co = mi @ fn(mw @ v.co)
        ob.data.update()


def smooth01(t0, t1, x):
    t = max(0.0, min(1.0, (x - t0) / (t1 - t0)))
    return t * t * (3 - 2 * t)


def section(sources, z, dz=0.012):
    """the extent of the sources' evaluated vertices in a slice at height z: (half width, front y, back y)"""
    pts = [v for vs in sources for v in vs if abs(v.z - z) < dz]
    if not pts:
        return None
    return max(abs(v.x) for v in pts), min(v.y for v in pts), max(v.y for v in pts)


def sring(a, y0, y1, z, n=40, e=2.6, cx=0.0):
    cy, b = (y0 + y1) / 2, (y1 - y0) / 2
    out = []
    for k in range(n):
        t = 2 * math.pi * k / n
        c, s = math.cos(t), math.sin(t)
        out.append((cx + a * math.copysign(abs(c) ** (2 / e), c), cy + b * math.copysign(abs(s) ** (2 / e), s), z))
    return out


def loft(name, rings, m, cap0=False, cap1=False, subdiv=1, closed=True, thick=0.0):
    n = len(rings[0])
    verts = [v for r in rings for v in r]
    faces = []
    span = n if closed else n - 1
    for i in range(len(rings) - 1):
        for k in range(span):
            k2 = (k + 1) % n
            faces.append((i * n + k, i * n + k2, (i + 1) * n + k2, (i + 1) * n + k))
    if cap0:
        faces.append(tuple(range(n))[::-1])
    if cap1:
        faces.append(tuple(range((len(rings) - 1) * n, len(rings) * n)))
    ob = mesh(name, verts, faces, m, subdiv=0)
    if thick:
        s = ob.modifiers.new('solid', 'SOLIDIFY'); s.thickness = thick; s.offset = 1
    if subdiv:
        ob.modifiers.new('sub', 'SUBSURF').levels = subdiv
    return ob


def fit_loft(name, sources, zs, m, grow=0.012, amax=None, e=2.6, n=40, **kw):
    """a closed garment hugging the sources' cross-sections at the heights zs, grown outward by `grow`"""
    rings, last = [], None
    for z in zs:
        s = section(sources, z) or last
        last = s
        a, y0, y1 = s
        a = a + grow
        if amax is not None:
            a = min(a, amax(z) if callable(amax) else amax)
        rings.append(sring(a, y0 - grow, y1 + grow, z, n=n, e=e))
    return loft(name, rings, m, **kw)


def box(name, c, size, m, rot=(0, 0, 0), bevel=0.0, subdiv=0):
    sx, sy, sz = (s / 2 for s in size)
    v = [(x, y, z) for x in (-sx, sx) for y in (-sy, sy) for z in (-sz, sz)]
    f = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
    R = (Matrix.Rotation(rot[2], 4, 'Z') @ Matrix.Rotation(rot[1], 4, 'Y') @ Matrix.Rotation(rot[0], 4, 'X'))
    ob = mesh(name, [Vector(c) + (R @ Vector(p)) for p in v], f, m, smooth=False)
    if bevel:
        b = ob.modifiers.new('bev', 'BEVEL'); b.width = bevel; b.segments = 2
    if subdiv:
        ob.modifiers.new('sub', 'SUBSURF').levels = subdiv
        for p in ob.data.polygons:
            p.use_smooth = True
    return ob


def cyl(name, c, r, h, m, n=16, axis='Z', r2=None, caps=True):
    r2 = r if r2 is None else r2
    verts = []
    for z, rr in ((-h / 2, r), (h / 2, r2)):
        for k in range(n):
            a = 2 * math.pi * k / n
            verts.append((rr * math.cos(a), rr * math.sin(a), z))
    faces = [(k, (k + 1) % n, n + (k + 1) % n, n + k) for k in range(n)]
    if caps:
        faces += [tuple(range(n))[::-1], tuple(range(n, 2 * n))]
    R = {'Z': Matrix.Identity(3), 'X': Matrix.Rotation(math.pi / 2, 3, 'Y'), 'Y': Matrix.Rotation(math.pi / 2, 3, 'X')}[axis]
    return mesh(name, [Vector(c) + R @ Vector(p) for p in verts], faces, m)


def ellipsoid(name, c, r, m, seg=16, rings=10):
    verts, faces = [], []
    for i in range(1, rings):
        th = math.pi * i / rings
        for k in range(seg):
            ph = 2 * math.pi * k / seg
            verts.append((c[0] + r[0] * math.sin(th) * math.cos(ph), c[1] + r[1] * math.sin(th) * math.sin(ph), c[2] + r[2] * math.cos(th)))
    for i in range(rings - 2):
        for k in range(seg):
            k2 = (k + 1) % seg
            faces.append((i * seg + k, i * seg + k2, (i + 1) * seg + k2, (i + 1) * seg + k))
    top, bot = len(verts), len(verts) + 1
    verts += [(c[0], c[1], c[2] + r[2]), (c[0], c[1], c[2] - r[2])]
    for k in range(seg):
        k2 = (k + 1) % seg
        faces.append((top, k2, k))
        faces.append((bot, (rings - 2) * seg + k, (rings - 2) * seg + k2))
    return mesh(name, verts, faces, m)


def tube(name, path, radii, m, n=10):
    """a round tube along a polyline"""
    verts, faces = [], []
    for i, p in enumerate(path):
        p = Vector(p)
        d = (Vector(path[min(i + 1, len(path) - 1)]) - Vector(path[max(i - 1, 0)])).normalized()
        u = d.orthogonal().normalized(); w = d.cross(u)
        for k in range(n):
            a = 2 * math.pi * k / n
            verts.append(p + (u * math.cos(a) + w * math.sin(a)) * radii[i])
    for i in range(len(path) - 1):
        for k in range(n):
            faces.append((i * n + k, i * n + (k + 1) % n, (i + 1) * n + (k + 1) % n, (i + 1) * n + k))
    faces += [tuple(range(n))[::-1], tuple(range((len(path) - 1) * n, len(path) * n))]
    return mesh(name, verts, faces, m)


def strap(name, pts, width, m, thick=0.006):
    """a flat strap through pts (lying on a surface), `width` wide across the direction of travel"""
    verts, faces = [], []
    for i, p in enumerate(pts):
        p = Vector(p)
        d = (Vector(pts[min(i + 1, len(pts) - 1)]) - Vector(pts[max(i - 1, 0)])).normalized()
        side = d.cross(Vector((0, 1, 0)))
        if side.length < 1e-3:
            side = d.cross(Vector((1, 0, 0)))
        side.normalize()
        verts += [p - side * width / 2, p + side * width / 2]
    for i in range(len(pts) - 1):
        faces.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
    ob = mesh(name, verts, faces, m)
    s = ob.modifiers.new('solid', 'SOLIDIFY'); s.thickness = thick
    return ob


def text(name, body, c, size, m, back=True):
    cu = bpy.data.curves.new(name, 'FONT')
    cu.body = body
    cu.size = size
    cu.align_x = 'CENTER'; cu.align_y = 'CENTER'
    cu.extrude = 0.0008
    cu.resolution_u = 2
    tmp = bpy.data.objects.new(name + '_tmp', cu)
    scene.collection.objects.link(tmp)
    tmp.rotation_euler = (math.pi / 2, 0, math.pi if back else 0)
    tmp.location = c
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(tmp.evaluated_get(dg))
    me.transform(tmp.matrix_world)
    bpy.data.objects.remove(tmp, do_unlink=True)
    return link(name, me, m)


def head_info():
    vs = world_verts(O['head__skin'])
    zmax = max(v.z for v in vs)
    return vs, zmax


def head_slice(z, dz=0.008):
    vs = [v for v in world_verts(O['head__skin']) if abs(v.z - z) < dz]
    return max(abs(v.x) for v in vs), min(v.y for v in vs), max(v.y for v in vs)


def scalp_shell(name, m, push, cut):
    """the head's skin faces kept by cut(centre, normal, info), pushed out along their normals: a cap of hair"""
    sk = O['head__skin']
    bm = bmesh.new(); bm.from_mesh(sk.data)
    bm.transform(sk.matrix_world)
    bm.normal_update()
    zs = [v.co.z for v in bm.verts]; ys = [v.co.y for v in bm.verts]
    info = dict(zmax=max(zs), zmin=min(zs), yc=(max(ys) + min(ys)) / 2, yh=(max(ys) - min(ys)) / 2)
    info['H'] = info['zmax'] - info['zmin']
    dead = [f for f in bm.faces if not cut(f.calc_center_median(), f.normal, info)]
    bmesh.ops.delete(bm, geom=dead, context='FACES')
    for v in bm.verts:
        v.co += v.normal * push
    return from_bm(name, bm, m)


def crop(m, depth=0.0045, low=0.40, front_lift=0.16):
    """short hair lying on the scalp (as in hero_bomber.py): the top of the head down to a hairline"""
    def cut(c, n, I):
        front = max(0.0, min(1.0, (I['yc'] - c.y) / I['yh']))
        return c.z >= I['zmax'] - I['H'] * (low - front_lift * front) and n.z >= -0.2
    return scalp_shell('head__hair', m, depth, cut)


# ------------------------------------------------------------------------------------------------ the base body
def strip():
    """the hero without his jacket details, beard, chain and watch; the jacket body stays as a garment shell"""
    kill('head__beard', 'head__goatee', 'head__moustache', 'torso__chain', 'handL__watch', 'handL__watchface',
         'armL__cuffzip', 'armR__cuffzip', 'torso__chestzip', 'torso__zip', 'torso__buckle', 'torso__pocket-1',
         'torso__pocket1', 'torso__stud-1', 'torso__stud1', 'torso__estud-1', 'torso__estud1', 'torso__epaulette-1',
         'torso__epaulette1', 'torso__yoke', 'torso__panel-1', 'torso__panel1')


def garment(m, keep_lapels=False, keep_belt=False):
    """jacket body, tee, collar and sleeves in one cloth: a closed top"""
    set_mat(['torso__jacket', 'torso__tee', 'torso__collar', 'armL__sleeve', 'armR__sleeve'], m)
    if not keep_lapels:
        kill('torso__lapel-1', 'torso__lapel1')
    if not keep_belt:
        kill('torso__belt')


def placket(m, z0=1.02, z1=1.45, buttons=None):
    """a strip down the front of the closed top, where the jacket was open"""
    tv = world_verts(O['torso__tee'], evaluated=True)
    pts = []
    for k in range(9):
        z = z0 + (z1 - z0) * k / 8
        s = section([tv], z)
        if s:
            pts.append((0.0, s[1] - 0.002, z))
    strap('torso__placket', pts, 0.022, m, thick=0.003)
    if buttons:
        for i, p in enumerate(pts[1:-1:2]):
            cyl(f'torso__button{i}', (p[0], p[1] - 0.004, p[2]), 0.006, 0.004, buttons, n=8, axis='Y')


def shoes(kind, upper, sole=None, lace=None):
    """sneaker: the boot's ankle shaft goes; dress: also no laces; boot: as it is"""
    set_mat(['feetL__boot', 'feetR__boot', 'feetL__shaft', 'feetR__shaft'], upper)
    if sole:
        set_mat(['feetL__sole', 'feetR__sole'], sole)
    if kind in ('sneaker', 'dress'):
        kill('feetL__shaft', 'feetR__shaft')
    if kind == 'dress':
        kill(*[f'feet{s}__lace{i}' for s in 'LR' for i in range(4)])
    elif lace:
        set_mat([f'feet{s}__lace{i}' for s in 'LR' for i in range(4)], lace)


def trousers(m, dark=None):
    set_mat(['legsL__jeans', 'legsR__jeans', 'legs__seat'], m)
    set_mat(['legsL__pocket', 'legsR__pocket'], dark or m)


TORSO = ['torso__jacket', 'torso__tee', 'torso__collar', 'torso__belt', 'torso__lapel-1', 'torso__lapel1']


def feminine():
    """narrower shoulders, waist and jaw, a softer brow, a little bust, fuller lips"""
    def body(p):
        x, y, z = p
        # torso narrower, most at the waist; bust forward at the chest
        k = 0.92 - 0.04 * smooth01(1.05, 1.18, z) * (1 - smooth01(1.22, 1.34, z))
        bust = 0.022 * math.exp(-((abs(x) - 0.075) ** 2) / 0.0028 - ((z - 1.355) ** 2) / 0.004) if y < 0 else 0
        return Vector((x * k, y - bust, z))
    deform(TORSO, body)

    def arm(p):
        s = 1 if p.x > 0 else -1
        return Vector((p.x - s * 0.014, p.y, p.z))
    deform([n for n in O.keys() if n.split('__')[0] in ('armL', 'armR', 'handL', 'handR')], arm)

    def head(p):
        x, y, z = p
        jaw = 1 - 0.12 * (1 - smooth01(1.56, 1.66, z))
        return Vector((x * 0.95 * jaw, y, z))
    deform([n for n in O.keys() if n.startswith('head__') or n == 'neck__skin'], head)
    deform(['neck__skin'], lambda p: Vector((p.x * 0.9, p.y * 0.92 + 0.0, p.z)))
    deform(['head__brow-1', 'head__brow1'], lambda p: Vector((p.x, p.y, p.z + (p.z - 1.71) * -0.35)))
    mat('lips', 0xb4515a, 0.45)


def long_hair(m, length=0.34, fringe=True):
    """a cap of hair over the scalp and a fall of it down the back past the shoulders, framing the face"""
    crop(m, depth=0.007, low=0.62, front_lift=0.34)
    vs, zmax = head_info()
    rings = []
    zs = [zmax - 0.05 - i * 0.03 for i in range(int(length / 0.03) + 1)]
    for i, z in enumerate(zs):
        zz = max(z, 1.60)
        a, y0, y1 = head_slice(zz)
        t = i / (len(zs) - 1)
        a = a + 0.012 + 0.03 * t
        back = y1 + 0.012 + 0.02 * t
        front = y0 + (y1 - y0) * (0.52 + 0.1 * t)       # the fall stays behind the face
        cy, b = (front + back) / 2, (back - front) / 2
        ring = []
        n = 24
        for k in range(n + 1):                             # an arc round the back, from one cheek to the other
            th = -math.pi * 0.06 + math.pi * 1.12 * k / n
            c, s = math.cos(th), math.sin(th)
            ring.append((a * math.copysign(abs(c) ** (2 / 2.4), c), cy + b * math.copysign(abs(s) ** (2 / 2.4), s), z))
        rings.append(ring)
    loft('head__hairfall', rings, m, closed=False, thick=0.014, subdiv=1)


def ponytail(m):
    crop(m, depth=0.0065, low=0.58, front_lift=0.3)
    vs, zmax = head_info()
    a, y0, y1 = head_slice(zmax - 0.05)
    tie = (0.0, y1 + 0.012, zmax - 0.06)
    ellipsoid('head__hairtie', tie, (0.03, 0.022, 0.026), m, seg=12, rings=8)
    tube('head__ponytail', [(0, tie[1] + 0.01, tie[2] - 0.0), (0, tie[1] + 0.04, tie[2] - 0.06),
                            (0, tie[1] + 0.045, tie[2] - 0.14), (0, tie[1] + 0.03, tie[2] - 0.22)],
         [0.03, 0.034, 0.026, 0.008], m, n=10)


# ------------------------------------------------------------------------------------------------ characters
def police():
    navy = mat('police_navy', 0x1d2840, 0.8)
    navy_dk = mat('police_navy_dark', 0x141b2c, 0.85)
    neon = mat('police_vest', 0xbfe01e, 0.6)
    refl = mat('police_reflect', 0xd9dde2, 0.35, 0.3)
    black = mat('police_black', 0x121214, 0.4)
    leather = mat('police_leather', 0x18181a, 0.35)
    gold = mat('police_gold', 0xd6ae45, 0.3, 1.0)
    silver = mat('police_silver', 0xc6cad0, 0.3, 1.0)
    strip()
    garment(navy)
    placket(navy_dk, buttons=silver)
    trousers(navy_dk)
    shoes('dress', mat('police_shoe', 0x0e0e10, 0.25), mat('police_sole', 0x151517, 0.8))
    kill('head__hair')                                   # the fade stays under the cap

    # high-vis vest: chest to hip, armholes at the shoulders, straps over them
    src = [world_verts(O[n], evaluated=True) for n in ('torso__jacket', 'torso__tee')]
    zs = [0.99 + i * 0.03 for i in range(15)]           # 0.99 .. 1.41
    fit_loft('torso__vest', src, zs, neon, grow=0.016, amax=lambda z: 0.2 - 0.05 * smooth01(1.25, 1.36, z), thick=0.004, n=32, subdiv=0)
    for sx in (-1, 1):
        x = sx * 0.1
        a, f, b = section(src, 1.40)
        strap(f'torso__vestStrap{sx}', [(x, f - 0.012, 1.40), (x, f + 0.02, 1.46), (x, (f + b) / 2, 1.485),
                                        (x, b - 0.02, 1.46), (x, b + 0.012, 1.40)], 0.065, neon, thick=0.005)
    for z in (1.08, 1.16):                               # two reflective bands all round
        a, f, b = section(src, z)
        loft(f'torso__band{z}', [sring(a + 0.0215, f - 0.0215, b + 0.0215, z - 0.014),
                                 sring(a + 0.0215, f - 0.0215, b + 0.0215, z + 0.014)], refl, subdiv=0)
    a, f, b = section(src, 1.29)
    text('torso__vestText', 'POLICE', (0, b + 0.024, 1.29), 0.07, refl, back=True)
    cyl('torso__badge', (0.085, f - 0.021, 1.33), 0.017, 0.004, gold, n=12, axis='Y')
    box('torso__nameplate', (-0.085, f - 0.02, 1.33), (0.06, 0.004, 0.014), silver)
    # radio on the left chest, with a short antenna
    box('torso__radio', (0.11, f - 0.035, 1.38), (0.04, 0.028, 0.075), black, bevel=0.004)
    cyl('torso__antenna', (0.12, f - 0.035, 1.44), 0.005, 0.05, black, n=6)

    # duty belt, holster on the right hip, pouches
    a, f, b = section(src, 1.0)
    loft('torso__dutybelt', [sring(a + 0.028, f - 0.028, b + 0.028, 0.975), sring(a + 0.028, f - 0.028, b + 0.028, 1.02)],
         leather, subdiv=0, thick=0.006)
    box('torso__buckle', (0, f - 0.036, 0.998), (0.05, 0.006, 0.034), silver)
    box('torso__holster', (-(a + 0.03), (f + b) / 2 + 0.01, 0.92), (0.035, 0.07, 0.16), leather, bevel=0.006)
    box('torso__gripcap', (-(a + 0.03), (f + b) / 2 + 0.005, 1.02), (0.03, 0.05, 0.05), black, bevel=0.004)
    for i, x in enumerate((0.09, 0.16)):
        box(f'torso__pouch{i}', (x, f - 0.04, 0.985), (0.045, 0.03, 0.05), leather, bevel=0.004)

    # peaked cap: band, a crown that widens to a flat top, a black visor, the badge
    vs, zmax = head_info()
    zb = zmax - 0.085
    a, y0, y1 = head_slice(zb + 0.02)
    a += 0.01; y0 -= 0.012; y1 += 0.01
    band = [sring(a, y0, y1, zb, n=32), sring(a, y0, y1, zb + 0.045, n=32)]
    loft('head__capband', band, black, subdiv=0)
    crown = [sring(a + 0.002, y0 - 0.002, y1 + 0.002, zb + 0.044, n=32),
             sring(a + 0.03, y0 - 0.04, y1 + 0.02, zb + 0.09, n=32),
             sring(a + 0.034, y0 - 0.046, y1 + 0.022, zb + 0.102, n=32)]
    crown[1] = [(x, y, z + 0.012 * max(0, -(y - (y0 + y1) / 2)) / ((y1 - y0) / 2)) for x, y, z in crown[1]]
    crown[2] = [(x, y, z + 0.016 * max(0, -(y - (y0 + y1) / 2)) / ((y1 - y0) / 2)) for x, y, z in crown[2]]
    loft('head__cap', crown, navy, cap1=True, subdiv=1)
    vis = []
    for k in range(13):                                   # half-disc visor, tipped down
        t = math.pi * k / 12
        vis.append((math.cos(t) * a * 0.98, y0 + 0.004 - math.sin(t) * 0.075, zb + 0.004 - math.sin(t) * 0.022))
    vf = [(0, k, k + 1) for k in range(1, 12)]
    v = mesh('head__visor', vis, vf, black)
    s = v.modifiers.new('solid', 'SOLIDIFY'); s.thickness = 0.006
    cyl('head__capbadge', (0, y0 - 0.026, zb + 0.07), 0.02, 0.006, gold, n=12, axis='Y')
    box('head__capcord', (0, y0 - 0.003, zb + 0.032), (a * 1.6, 0.004, 0.008), gold)


def office():
    suit = mat('outer', 0x34363c, 0.7)
    shirt = mat('top', 0xeef0f2, 0.8)
    tie = mat('accent', 0x6e1c28, 0.55)
    strip()
    set_mat(['torso__jacket', 'torso__collar', 'armL__sleeve', 'armR__sleeve', 'torso__lapel-1', 'torso__lapel1'], suit)
    set_mat('torso__tee', shirt)
    kill('torso__belt')
    tv = world_verts(O['torso__tee'], evaluated=True)
    pts = []
    for k in range(7):
        z = 1.44 - 0.4 * k / 6
        s = section([tv], z)
        pts.append((0.0, s[1] - 0.003, z))
    strap('torso__tie', pts, 0.05, tie, thick=0.004)
    box('torso__knot', (0, pts[0][1] - 0.004, 1.45), (0.034, 0.016, 0.03), tie, bevel=0.005)
    # shirt collar points either side of the knot
    for sx in (-1, 1):
        box(f'torso__shirtcollar{sx}', (sx * 0.035, pts[0][1] - 0.004, 1.455), (0.045, 0.006, 0.03), shirt, rot=(0, sx * 0.5, 0))
    trousers(mat('bottom', 0x2f3136, 0.7))
    shoes('dress', mat('shoes', 0x141416, 0.25), mat('shoes_sole', 0x0f0f10, 0.8))
    # a briefcase-free commuter: a slim lanyard badge
    a, f, b = section([tv], 1.3)
    box('torso__idcard', (0.07, f - 0.008, 1.2), (0.04, 0.004, 0.055), mat('id', 0xf4f4f2, 0.5))
    strap('torso__lanyard', [(0.035, f - 0.004, 1.46), (0.06, f - 0.006, 1.32), (0.07, f - 0.007, 1.23)], 0.008, mat('id_strap', 0x2a62c9, 0.6))


def student():
    hood = mat('top', 0x6f7a87, 0.9)
    hood_dk = mat('top_dark', 0x5a6370, 0.92)
    strip()
    garment(hood)
    src = [world_verts(O[n], evaluated=True) for n in ('torso__jacket', 'torso__tee')]
    # the hood, down: a soft fold on the upper back and a roll round the back of the neck
    a, f, b = section(src, 1.40)
    ellipsoid('torso__hood', (0, b + 0.012, 1.39), (0.12, 0.03, 0.085), hood, seg=18, rings=10)
    a, f, b = section(src, 1.47)
    roll = [(0.11 * math.cos(t), (f + b) / 2 + 0.035 + 0.075 * math.sin(t), 1.475 + 0.012 * math.sin(t))
            for t in [math.pi * (-0.05 + 1.1 * k / 12) for k in range(13)]]
    tube('torso__hoodroll', roll, [0.022] * len(roll), hood, n=10)
    # kangaroo pocket and drawstrings
    a, f, b = section(src, 1.1)
    pk = [(-0.11, f - 0.004, 1.04), (0.11, f - 0.004, 1.04), (0.085, f - 0.004, 1.17), (-0.085, f - 0.004, 1.17)]
    p = mesh('torso__pocket', pk, [(0, 1, 2, 3)], hood_dk)
    s = p.modifiers.new('solid', 'SOLIDIFY'); s.thickness = 0.008
    a, f, b = section(src, 1.42)
    for sx in (-1, 1):
        tube(f'torso__string{sx}', [(sx * 0.03, f - 0.006, 1.44), (sx * 0.032, f - 0.01, 1.36), (sx * 0.03, f - 0.012, 1.3)],
             [0.004, 0.004, 0.004], mat('top_light', 0xe8e8e4, 0.8), n=6)
    # ribbed hem and cuffs
    for nm, src_ob, h in (('torso__hem', 'torso__jacket', 0.05), ('armL__cuff', 'armL__sleeve', 0.04), ('armR__cuff', 'armR__sleeve', 0.04)):
        vs = world_verts(O[src_ob], evaluated=True)
        z0 = min(v.z for v in vs)
        if nm == 'torso__hem':
            a, f, b = section([vs], z0 + 0.02, dz=0.02)
            loft(nm, [sring(a + 0.002, f - 0.002, b + 0.002, z0 - 0.004), sring(a + 0.002, f - 0.002, b + 0.002, z0 + h)], hood_dk, subdiv=0, thick=0.006)
    trousers(mat('bottom', 0x3d4e68, 0.9), mat('bottom_dark', 0x2f3d52, 0.9))
    shoes('sneaker', mat('shoes', 0xf2f2ef, 0.6), mat('shoes_sole', 0xdedcd6, 0.75), mat('shoes_lace', 0xf6f6f4, 0.7))
    # backpack with straps over the shoulders
    a, f, b = section(src, 1.25)
    bag = mat('bag', 0x24272c, 0.7)
    bag_dk = mat('bag_dark', 0x1a1c20, 0.75)
    box('torso__backpack', (0, b + 0.075, 1.24), (0.27, 0.13, 0.36), bag, bevel=0.03, subdiv=1)
    box('torso__backpocket', (0, b + 0.145, 1.16), (0.2, 0.04, 0.15), bag_dk, bevel=0.015, subdiv=1)
    for sx in (-1, 1):
        x = sx * 0.09
        a1, f1, b1 = section(src, 1.42)
        strap(f'torso__bpstrap{sx}', [(x, b + 0.02, 1.38), (x, (f1 + b1) / 2, 1.49), (x * 1.1, f1 - 0.008, 1.42),
                                      (x * 1.25, f - 0.006, 1.25), (x * 1.4, f - 0.002, 1.12)], 0.034, bag_dk, thick=0.005)
    crop(mat('hair', 0x15100c, 0.75), depth=0.009, low=0.46, front_lift=0.1)


def elder():
    padded = mat('outer', 0xb0452e, 0.55)
    padded_dk = mat('outer_dark', 0x8a3524, 0.6)
    strip()
    garment(padded)
    src = [world_verts(O[n], evaluated=True) for n in ('torso__jacket', 'torso__tee')]
    # quilting: raised seams round the body every 8 cm, a zip down the front
    for i, z in enumerate((1.06, 1.14, 1.22, 1.30, 1.38)):
        a, f, b = section(src, z)
        loft(f'torso__quilt{i}', [sring(a + 0.004, f - 0.004, b + 0.004, z - 0.006), sring(a + 0.004, f - 0.004, b + 0.004, z + 0.006)],
             padded_dk, subdiv=0)
    placket(padded_dk)
    for s in 'LR':
        vs = world_verts(O[f'arm{s}__sleeve'], evaluated=True)
        z0, z1 = min(v.z for v in vs), max(v.z for v in vs)
        for k in range(1, 5):
            z = z0 + (z1 - z0) * k / 5
            ring = [v for v in vs if abs(v.z - z) < 0.01]
            if not ring:
                continue
            cx = sum(v.x for v in ring) / len(ring); cy = sum(v.y for v in ring) / len(ring)
            r = max((Vector((v.x - cx, v.y - cy, 0))).length for v in ring) + 0.003
            loft(f'arm{s}__quilt{k}', [sring(r, cy - r, cy + r, z - 0.005, n=16, e=2, cx=cx), sring(r, cy - r, cy + r, z + 0.005, n=16, e=2, cx=cx)],
                 padded_dk, subdiv=0)
    trousers(mat('bottom', 0xb8a887, 0.85), mat('bottom_dark', 0xa19274, 0.85))
    shoes('sneaker', mat('shoes', 0x5a5d63, 0.6), mat('shoes_sole', 0xd8d6d0, 0.75), mat('shoes_lace', 0x3a3c40, 0.7))
    # grey hair under a cap
    grey = mat('hair_grey', 0x9c9a96, 0.85)
    set_mat('head__fade', grey)
    kill('head__hair')
    crop(grey, depth=0.0045, low=0.40, front_lift=0.14)
    vs, zmax = head_info()
    zb = zmax - 0.07
    a, y0, y1 = head_slice(zb + 0.01)
    a += 0.012; y0 -= 0.012; y1 += 0.012
    hat = mat('hat', 0x2b3a2e, 0.8)
    cap = [sring(a, y0, y1, zb, n=32)]
    for k in range(1, 6):
        t = k / 5
        sh = math.cos(t * math.pi / 2)
        cap.append(sring(a * sh + 0.002, (y0 + y1) / 2 + (y0 - (y0 + y1) / 2) * sh, (y0 + y1) / 2 + (y1 - (y0 + y1) / 2) * sh,
                         zb + 0.078 * math.sin(t * math.pi / 2) + 0.003, n=32))
    loft('head__cap', cap, hat, cap1=True, subdiv=1)
    vis = []
    for k in range(13):
        t = math.pi * k / 12
        vis.append((math.cos(t) * a * 0.9, y0 + 0.01 - math.sin(t) * 0.08, zb + 0.008 - math.sin(t) * 0.012))
    v = mesh('head__visor', vis, [(0, k, k + 1) for k in range(1, 12)], hat)
    s = v.modifiers.new('solid', 'SOLIDIFY'); s.thickness = 0.006


def woman_coat():
    coat = mat('outer', 0xa88a64, 0.75)
    coat_dk = mat('outer_dark', 0x8c7150, 0.8)
    strip()
    garment(coat, keep_lapels=True, keep_belt=True)
    set_mat(['torso__lapel-1', 'torso__lapel1'], coat_dk)
    set_mat('torso__tee', mat('top', 0x1f1f22, 0.85))
    set_mat('torso__belt', coat_dk)
    feminine()
    src = [world_verts(O[n], evaluated=True) for n in ('torso__jacket',)]
    # the coat's skirt from the hem to below the knee, flaring, with a front overlap
    vs = src[0]
    z0 = min(v.z for v in vs)
    a, f, b = section(src, z0 + 0.03, dz=0.03)
    rings = []
    for i in range(6):
        t = i / 5
        z = z0 + 0.03 - t * 0.5
        g = 0.004 + 0.07 * t
        rings.append(sring(a + g, f - g * 0.8, b + g * 0.9, z, n=40))
    loft('legs__coatskirt', rings, coat, thick=0.006, subdiv=1)
    strap('legs__overlap', [(0.03, f - 0.006, z0 + 0.04), (0.035, f - 0.006 - 0.056, z0 - 0.46)], 0.012, coat_dk, thick=0.003)
    for i, z in enumerate((1.3, 1.18, 1.06)):                 # buttons on the coat's front panels
        for sx in (-1, 1):
            near = [v for v in vs if abs(v.z - z) < 0.02 and abs(v.x - sx * 0.11) < 0.02]
            y = min(v.y for v in near)
            cyl(f'torso__cbutton{i}{sx}', (sx * 0.11, y - 0.004, z), 0.009, 0.005, coat_dk, n=10, axis='Y')
    trousers(mat('bottom', 0x1e1f23, 0.8))
    shoes('boot', mat('shoes', 0x2a1f19, 0.35), mat('shoes_sole', 0x161413, 0.85), mat('shoes_lace', 0x2a1f19, 0.4))
    kill(*[f'feet{s}__lace{i}' for s in 'LR' for i in range(4)])
    kill('head__hair')
    hair = mat('hair', 0x231711, 0.7)
    set_mat('head__fade', hair)
    long_hair(hair, length=0.32)
    # shoulder bag on the right hip, strap over the left shoulder
    bag = mat('bag', 0x3a2418, 0.45)
    a, f, b = section(src, 1.02)
    box('torso__handbag', (-(a + 0.045), (f + b) / 2, 1.0), (0.06, 0.22, 0.17), bag, bevel=0.015, subdiv=1)
    a1, f1, b1 = section(src, 1.42)
    strap('torso__bagstrap', [(-(a + 0.04), (f + b) / 2 - 0.05, 1.08), (-0.02, f1 - 0.016, 1.3), (0.1, f1 - 0.012, 1.42),
                              (0.12, (f1 + b1) / 2, 1.475), (0.1, b1 + 0.012, 1.42), (-0.02, b1 + 0.016, 1.3),
                              (-(a + 0.04), (f + b) / 2 + 0.05, 1.08)], 0.02, bag, thick=0.004)


def woman_casual():
    knit = mat('top', 0xd9cbb3, 0.95)
    knit_dk = mat('top_dark', 0xc4b59b, 0.95)
    strip()
    garment(knit)
    feminine()
    src = [world_verts(O[n], evaluated=True) for n in ('torso__jacket', 'torso__tee')]
    # ribbed hem and cuffs, a crew neck
    vs = src[0]
    z0 = min(v.z for v in vs)
    a, f, b = section(src, z0 + 0.03, dz=0.03)
    ribs = 56
    rings = []
    for z in (z0 - 0.004, z0 + 0.06):
        r = sring(a + 0.004, f - 0.004, b + 0.004, z, n=ribs)
        rings.append([(x * (1.03 if k % 2 else 1), y, zz) for k, (x, y, zz) in enumerate(r)])
    loft('torso__hem', rings, knit_dk, subdiv=0, thick=0.006)
    # wide jeans: the legs flare from the knee
    def wide(p):
        if p.z > 0.6:
            return p
        t = smooth01(0.6, 0.08, p.z)
        cx = 0.1 if p.x > 0 else -0.1
        return Vector((cx + (p.x - cx) * (1 + 0.45 * t), p.y * (1 + 0.4 * t), p.z))
    deform(['legsL__jeans', 'legsR__jeans'], wide)
    trousers(mat('bottom', 0x7d93b0, 0.9), mat('bottom_dark', 0x6a7f9b, 0.9))
    shoes('sneaker', mat('shoes', 0xeeece6, 0.6), mat('shoes_sole', 0xe0ddd5, 0.75), mat('shoes_lace', 0xf2f0ea, 0.7))
    kill('head__hair')
    hair = mat('hair', 0x2c1c14, 0.7)
    set_mat('head__fade', hair)
    ponytail(hair)
    # small cross-body bag
    bag = mat('bag', 0x1c1c1f, 0.5)
    a, f, b = section(src, 1.12)
    box('torso__crossbag', (0.14, f - 0.03, 1.1), (0.15, 0.05, 0.11), bag, bevel=0.012, subdiv=1)
    a1, f1, b1 = section(src, 1.42)
    strap('torso__crossstrap', [(0.2, f - 0.02, 1.12), (0.04, f1 - 0.012, 1.3), (-0.1, f1 - 0.01, 1.42),
                                (-0.12, (f1 + b1) / 2, 1.475), (-0.1, b1 + 0.01, 1.42), (0.04, b1 + 0.012, 1.3),
                                (0.2, b + 0.02, 1.12)], 0.016, bag, thick=0.004)


BUILD = {'police': police, 'office': office, 'student': student, 'elder': elder, 'woman_coat': woman_coat,
         'woman_casual': woman_casual}


# ------------------------------------------------------------------------------------------------ lighter mesh
def lighten():
    """subdivision once for the clothes, none for the small parts; the dense head shells decimated"""
    heavy = {'head__skin': 2000, 'head__fade': 1200, 'head__hair': 1200}
    for ob in list(O):
        if ob.type != 'MESH':
            continue
        polys = len(ob.data.polygons)
        for md in ob.modifiers:
            if md.type == 'SUBSURF':
                part = ob.name.split('__')[-1]
                small = part.startswith(('ear', 'eye', 'lid', 'wing', 'iris', 'finger', 'thumb', 'lace'))
                lvl = 0 if ob.name in heavy or polys > 1200 or small or ob.name == 'torso__tee' else 1
                md.levels = md.render_levels = lvl
        tris = sum(len(p.vertices) - 2 for p in ob.data.polygons)
        if ob.name in heavy and tris > heavy[ob.name]:
            d = ob.modifiers.new('lod', 'DECIMATE')
            d.ratio = heavy[ob.name] / tris


BUILD[WHO]()
lighten()
bpy.context.view_layer.update()
dg = bpy.context.evaluated_depsgraph_get()
tris = 0
for ob in O:
    if ob.type == 'MESH':
        e = ob.evaluated_get(dg); me = e.to_mesh()
        tris += sum(len(p.vertices) - 2 for p in me.polygons)
        e.to_mesh_clear()
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print(f'PEOPLE OK {WHO} tris={tris} -> {OUT}')
