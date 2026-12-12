# Two original Seoul street bikes for the game's traffic, built in Blender from code:
#   scooter__*  a 125 cc step-through delivery scooter (13" wheels, leg shield, flat floorboard, a top box on a
#               rear rack — the 배달 scooter that fills Seoul's side streets)
#   bike__*     a 125 cc commuter motorcycle (17" spoked wheels, round headlamp, tank, upswept silencer)
# Metres, 1:1, front toward -Y, up +Z (glTF export turns it to +z forward), centred on x = 0, wheels on the ground.
# Materials: `paint` (body colour, recoloured per bike in the game), `box` (the delivery box, recoloured),
# `seat`, `trim_black`, `metal`, `chrome`, `tyre`, `rim`, `lamp_white`, `lamp_red`, `lamp_amber`, `plate`.
# Wheels are their own objects (`<bike>__wheel_f`, `<bike>__wheel_r`) with the origin on the axle; the front fork,
# bars and headlamp are `<bike>__steer`, with its origin on the steering head.
#
#   blender -b --factory-startup -P tools/blender/moto.py -- out.glb [out.blend]
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/moto.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, emit=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if emit:
        p.inputs['Emission Color'].default_value = srgb(hexc)
        p.inputs['Emission Strength'].default_value = emit
    MATS[name] = m
    return m


ORDER = ['paint', 'box', 'seat', 'trim_black', 'metal', 'chrome', 'tyre', 'rim', 'lamp_white', 'lamp_red', 'lamp_amber', 'plate']
mat('paint', 0xe8e8e4, 0.3, 0.2)
mat('box', 0x2fb5a6, 0.45)
mat('seat', 0x161617, 0.7)
mat('trim_black', 0x0e0e0f, 0.5)
mat('metal', 0x6b6e73, 0.45, 0.8)
mat('chrome', 0xd6d9de, 0.15, 1.0)
mat('tyre', 0x141414, 0.9)
mat('rim', 0x2a2b2e, 0.35, 0.6)
mat('lamp_white', 0xf4f6ff, 0.2, emit=3.0)
mat('lamp_red', 0xe0140c, 0.25, emit=2.0)
mat('lamp_amber', 0xff8a10, 0.25, emit=2.0)
mat('plate', 0xf4f4f0, 0.5)
MI = {n: i for i, n in enumerate(ORDER)}


class Part:
    """collects geometry for one object, by material"""

    def __init__(self):
        self.bm = bmesh.new()

    def add(self, src, m):
        for f in src.faces:
            f.material_index = MI[m]
        me = bpy.data.meshes.new('_t')
        src.to_mesh(me)
        src.free()
        self.bm.from_mesh(me)
        bpy.data.meshes.remove(me)

    def build(self, name, origin=None, sharp=40):
        me = bpy.data.meshes.new(name)
        if origin is not None:
            bmesh.ops.translate(self.bm, verts=self.bm.verts, vec=-Vector(origin))
        bmesh.ops.recalc_face_normals(self.bm, faces=self.bm.faces)
        self.bm.to_mesh(me)
        self.bm.free()
        for n in ORDER:
            me.materials.append(MATS[n])
        for p in me.polygons:
            p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(sharp))
        ob = bpy.data.objects.new(name, me)
        if origin is not None:
            ob.location = Vector(origin)
        scene.collection.objects.link(ob)
        return ob


def loft(sections, segs=20, cap=True):
    """a smooth body through superellipse sections (y, cz, rx, rz[, n, cx]) taken across the bike (x-z plane)"""
    bm = bmesh.new()
    rings = []
    for sec in sections:
        y, cz, rx, rz = sec[:4]
        n = sec[4] if len(sec) > 4 else 2.0
        cx = sec[5] if len(sec) > 5 else 0.0
        ring = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            c, s = math.cos(a), math.sin(a)
            x = cx + rx * math.copysign(abs(c) ** (2 / n), c)
            z = cz + rz * math.copysign(abs(s) ** (2 / n), s)
            ring.append(bm.verts.new((x, y, z)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    if cap:
        for ring in (rings[0], rings[-1]):
            c = sum((v.co for v in ring), Vector()) / len(ring)
            cv = bm.verts.new(c)
            for k in range(segs):
                bm.faces.new((ring[k], ring[(k + 1) % segs], cv))
    return bm


def loft_z(sections, segs=20):
    """like loft, but the sections (z, cy, rx, ry[, n]) are horizontal: for upright panels such as a leg shield"""
    bm = loft([(z, 0.0, rx, ry, *rest) for (z, cy, rx, ry, *rest) in sections], segs)
    # the loft ran along y with rings in x-z; turn it upright (y -> z, z -> y) and shift each ring to its cy
    cys = {round(z, 5): cy for (z, cy, *_r) in sections}
    for v in bm.verts:
        y, z = v.co.y, v.co.z
        v.co.y, v.co.z = z, y
    for v in bm.verts:
        zs = sorted(cys)
        z = v.co.z
        k = min(range(len(zs)), key=lambda i: abs(zs[i] - z))
        v.co.y += cys[zs[k]]
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def box(x0, x1, y0, y1, z0, z1, bevel=0.0, seg=2):
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector(((x0 + x1) / 2 + v.co.x * (x1 - x0), (y0 + y1) / 2 + v.co.y * (y1 - y0), (z0 + z1) / 2 + v.co.z * (z1 - z0)))
    if bevel:
        bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    return bm


def tube(a, b, r, segs=10):
    a, b = Vector(a), Vector(b)
    d = b - a
    bm = bmesh.new()
    bmesh.ops.create_cone(bm, cap_ends=True, segments=segs, radius1=r, radius2=r, depth=d.length)
    mtx = Matrix.Translation((a + b) / 2) @ d.to_track_quat('Z', 'Y').to_matrix().to_4x4()
    bmesh.ops.transform(bm, matrix=mtx, verts=bm.verts)
    return bm


def path(points, r, segs=8):
    """a bent tube through points (joined straight runs with ball joints)"""
    bm = bmesh.new()
    me = bpy.data.meshes.new('_t')
    for p, q in zip(points, points[1:]):
        t = tube(p, q, r, segs)
        t.to_mesh(me); t.free(); bm.from_mesh(me)
    for p in points[1:-1]:
        s = bmesh.new()
        bmesh.ops.create_uvsphere(s, u_segments=segs, v_segments=6, radius=r)
        bmesh.ops.translate(s, verts=s.verts, vec=Vector(p))
        s.to_mesh(me); s.free(); bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return bm


def disc(c, axis, r, depth, segs=16):
    """a short cylinder centred at c along axis ('x', 'y' or 'z')"""
    c = Vector(c)
    d = {'x': Vector((1, 0, 0)), 'y': Vector((0, 1, 0)), 'z': Vector((0, 0, 1))}[axis] * depth / 2
    return tube(c - d, c + d, r, segs)


def revolve(profile, segs=28):
    """about the x axis; profile: (x, r)"""
    bm = bmesh.new()
    rings = []
    for (px, pr) in profile:
        rings.append([bm.verts.new((px, math.cos(2 * math.pi * k / segs) * pr, math.sin(2 * math.pi * k / segs) * pr)) for k in range(segs)])
    for i in range(len(rings) - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            bm.faces.new((rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k]))
    return bm


def wheel(name, y, r, w, spoked, origin_z=None):
    p = Part()
    rt = r - 0.065 if not spoked else r - 0.055    # rim radius
    p.add(revolve([(-w / 2, rt - 0.005), (-w / 2 - 0.004, rt + 0.03), (-w * 0.38, r - 0.012), (0, r), (w * 0.38, r - 0.012),
                   (w / 2 + 0.004, rt + 0.03), (w / 2, rt - 0.005)]), 'tyre')
    p.add(revolve([(w / 2 - 0.01, rt - 0.005), (w * 0.3, rt - 0.02), (-w * 0.3, rt - 0.02), (-w / 2 + 0.01, rt - 0.005)]), 'rim' if not spoked else 'chrome')
    if spoked:
        for k in range(16):
            a = 2 * math.pi * k / 16
            side = 0.035 if k % 2 else -0.035
            p.add(tube((side, math.cos(a + 0.3) * 0.045, math.sin(a + 0.3) * 0.045), (0, math.cos(a) * (rt - 0.02), math.sin(a) * (rt - 0.02)), 0.0035, 4), 'chrome')
        p.add(disc((0, 0, 0), 'x', 0.05, 0.09), 'metal')
    else:
        # cast five-spoke wheel
        for k in range(5):
            a = 2 * math.pi * k / 5
            p.add(tube((0, math.cos(a) * 0.05, math.sin(a) * 0.05), (0, math.cos(a) * (rt - 0.02), math.sin(a) * (rt - 0.02)), 0.018, 6), 'rim')
        p.add(disc((0, 0, 0), 'x', 0.055, w * 0.7), 'rim')
    p.add(disc((0.02, 0, 0), 'x', 0.11 if not spoked else 0.1, 0.008, 20), 'metal')   # brake disc
    bm = p.bm
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((0, y, r)))
    return p.build(name, origin=(0, y, r))


# ================================================================================================ scooter

def scooter():
    N = 'scooter__'
    R = 0.27
    YF, YR = -0.67, 0.66
    body, steer = Part(), Part()
    # floorboard and the tunnel to the rear body
    body.add(box(-0.17, 0.17, -0.48, 0.06, 0.24, 0.36, bevel=0.03), 'paint')
    body.add(box(-0.175, 0.175, -0.48, 0.06, 0.355, 0.37, bevel=0.005), 'trim_black')      # rubber mat
    # leg shield / apron: a blob from the floor up to the bars, its face toward the front
    body.add(loft_z([(0.3, -0.6, 0.15, 0.1, 2.6), (0.34, -0.62, 0.18, 0.13, 2.8), (0.5, -0.67, 0.21, 0.14, 2.8),
                     (0.72, -0.7, 0.215, 0.13, 2.8), (0.9, -0.68, 0.2, 0.12, 2.6), (0.98, -0.65, 0.16, 0.1, 2.4),
                     (1.0, -0.64, 0.1, 0.06, 2.2)], segs=24), 'paint')
    # rear body: under the seat, round the engine, tapering to the tail
    body.add(loft([(-0.02, 0.45, 0.13, 0.12, 2.4), (0.08, 0.52, 0.18, 0.2, 2.6), (0.35, 0.58, 0.2, 0.22, 2.8),
                   (0.65, 0.62, 0.19, 0.2, 2.6), (0.88, 0.66, 0.14, 0.15, 2.4), (0.98, 0.69, 0.08, 0.09, 2.2)], segs=24), 'paint')
    # seat: two-level saddle
    body.add(loft([(-0.08, 0.78, 0.12, 0.05, 2.5), (0.0, 0.8, 0.15, 0.07, 2.8), (0.25, 0.8, 0.16, 0.07, 2.8),
                   (0.42, 0.83, 0.15, 0.08, 2.8), (0.62, 0.85, 0.13, 0.07, 2.6), (0.72, 0.84, 0.09, 0.05, 2.2)], segs=20), 'seat')
    # engine unit and swing arm on the left, silencer on the right
    body.add(box(0.02, 0.15, 0.1, 0.72, 0.17, 0.38, bevel=0.05), 'metal')
    body.add(loft([(0.25, 0.36, 0.05, 0.05), (0.4, 0.38, 0.06, 0.065), (0.75, 0.42, 0.06, 0.065), (0.86, 0.44, 0.045, 0.05)], segs=14, cap=True), 'metal')
    for sec in ([(0.25, 0.36, 0.05, 0.05, 2, -0.15), (0.4, 0.38, 0.06, 0.065, 2, -0.17), (0.75, 0.42, 0.06, 0.065, 2, -0.17), (0.86, 0.44, 0.045, 0.05, 2, -0.17)],):
        body.add(loft(sec, segs=14), 'chrome')
    body.add(tube((-0.15, 0.1, 0.26), (-0.17, 0.3, 0.36), 0.022), 'metal')
    # rear shock, rear fender, tail lamp, plate, indicators
    body.add(tube((-0.12, 0.6, 0.32), (-0.12, 0.5, 0.6), 0.025), 'chrome')
    body.add(loft([(0.55, 0.5, 0.07, 0.04), (0.75, 0.48, 0.08, 0.05), (0.98, 0.55, 0.07, 0.04)], segs=12), 'trim_black')
    body.add(box(-0.08, 0.08, 0.97, 1.0, 0.66, 0.72, bevel=0.01), 'lamp_red')
    body.add(box(-0.09, 0.09, 1.0, 1.01, 0.5, 0.6), 'plate')
    for s in (1, -1):
        body.add(box(s * 0.11 - 0.025, s * 0.11 + 0.025, 0.95, 0.99, 0.7, 0.73), 'lamp_amber')
    # passenger footpegs
    for s in (1, -1):
        body.add(tube((s * 0.17, 0.3, 0.32), (s * 0.24, 0.32, 0.32), 0.012, 6), 'trim_black')
    # the delivery rack and top box: a 45 l insulated box, rounded, on a black frame
    body.add(box(-0.2, 0.2, 0.62, 1.0, 0.86, 0.885), 'trim_black')
    for s in (1, -1):
        body.add(tube((s * 0.19, 0.62, 0.885), (s * 0.19, 0.6, 0.72), 0.012, 6), 'trim_black')
    body.add(box(-0.25, 0.25, 0.55, 1.02, 0.89, 1.34, bevel=0.04, seg=3), 'box')
    body.add(box(-0.252, 0.252, 0.6, 0.97, 1.27, 1.29), 'trim_black')        # lid seam
    body.add(box(-0.05, 0.05, 1.02, 1.035, 1.17, 1.22), 'chrome')             # latch
    # Non-emissive reflective tape, lid hinges and a tubular box guard.
    # Keep these in the body mesh to preserve the game's material batching.
    body.add(box(-0.20, 0.20, 1.021, 1.026, 1.01, 1.045), 'plate')
    for s in (-1, 1):
        x = s * 0.252
        body.add(box(x - 0.003, x + 0.003, 0.64, 0.94, 1.01, 1.045), 'plate')
        body.add(box(s * 0.15 - 0.025, s * 0.15 + 0.025, 0.545, 0.554, 1.24, 1.31), 'metal')
        body.add(tube((s * 0.27, 0.58, 0.91), (s * 0.27, 1.04, 0.91), 0.012, 6), 'metal')
        body.add(tube((s * 0.27, 1.04, 0.91), (s * 0.27, 1.04, 1.12), 0.012, 6), 'metal')
    body.add(tube((-0.27, 1.04, 0.91), (0.27, 1.04, 0.91), 0.012, 6), 'metal')
    # centre stand
    body.add(tube((0.0, 0.25, 0.2), (0.0, 0.3, 0.03), 0.014, 6), 'trim_black')

    # steer: fork, front fender, headset with the headlamp, bars, grips, mirrors
    head = Vector((0, -0.58, 0.95))
    for s in (1, -1):
        steer.add(tube((s * 0.07, YF, R), (s * 0.07, -0.6, 0.8), 0.022), 'metal')
    steer.add(loft([(-0.86, 0.47, 0.06, 0.03), (-0.78, 0.55, 0.075, 0.035), (-0.64, 0.58, 0.075, 0.035), (-0.5, 0.54, 0.06, 0.03)], segs=12), 'paint')
    steer.add(loft([(-0.76, 1.0, 0.07, 0.06, 2.4), (-0.72, 1.01, 0.19, 0.09, 2.6), (-0.58, 1.03, 0.2, 0.09, 2.6), (-0.48, 1.02, 0.12, 0.07, 2.4)], segs=22), 'paint')
    steer.add(box(-0.11, 0.11, -0.775, -0.755, 0.98, 1.04, bevel=0.012), 'lamp_white')
    steer.add(box(-0.07, 0.07, -0.555, -0.5, 1.07, 1.11, bevel=0.01), 'trim_black')     # dash
    steer.add(tube((-0.33, -0.58, 1.06), (0.33, -0.58, 1.06), 0.013), 'trim_black')
    for s in (1, -1):
        steer.add(tube((s * 0.26, -0.58, 1.06), (s * 0.37, -0.58, 1.06), 0.02), 'seat')
        steer.add(tube((s * 0.2, -0.58, 1.08), (s * 0.25, -0.6, 1.22), 0.007, 5), 'chrome')
        steer.add(box(s * 0.25 - 0.05, s * 0.25 + 0.05, -0.62, -0.59, 1.2, 1.27, bevel=0.012), 'trim_black')
        steer.add(box(s * 0.2 - 0.03, s * 0.2 + 0.03, -0.79, -0.77, 0.92, 0.95), 'lamp_amber')
        steer.add(tube((s * 0.3, -0.6, 1.07), (s * 0.3, -0.66, 1.05), 0.006, 4), 'chrome')   # brake levers
    body.build(N + 'body')
    steer.build(N + 'steer', origin=head)
    wheel(N + 'wheel_f', YF, R, 0.11, spoked=False)
    wheel(N + 'wheel_r', YR, R, 0.12, spoked=False)


# ================================================================================================ motorcycle

def bike():
    N = 'bike__'
    R = 0.3
    YF, YR = -0.66, 0.64
    body, steer = Part(), Part()
    # frame: a backbone from the steering head over the engine to the seat rails
    body.add(path([(0, -0.5, 0.96), (0, -0.25, 0.86), (0, 0.05, 0.64), (0, 0.15, 0.4)], 0.025), 'trim_black')
    for s in (1, -1):
        body.add(path([(s * 0.08, 0.02, 0.8), (s * 0.08, 0.55, 0.85), (s * 0.06, 0.8, 0.86)], 0.014), 'trim_black')
        body.add(tube((s * 0.08, 0.15, 0.42), (s * 0.08, 0.5, 0.82), 0.012), 'trim_black')
        # swing arm and twin shocks
        body.add(tube((s * 0.09, 0.12, 0.4), (s * 0.09, YR, R), 0.02), 'trim_black')
        body.add(tube((s * 0.1, 0.58, 0.36), (s * 0.1, 0.5, 0.8), 0.022), 'chrome')
    # engine: crankcase, cylinder leaning forward, its head with fins
    body.add(box(-0.14, 0.14, -0.2, 0.16, 0.27, 0.53, bevel=0.06, seg=3), 'metal')
    body.add(box(-0.08, 0.08, -0.3, -0.12, 0.46, 0.7, bevel=0.03), 'metal')
    for k in range(5):
        z = 0.5 + k * 0.04
        body.add(box(-0.1, 0.1, -0.33, -0.1, z, z + 0.012), 'metal')
    body.add(disc((0.15, -0.02, 0.38), 'x', 0.09, 0.03, 20), 'chrome')     # clutch cover
    # tank, side panels, seat, tail
    body.add(loft([(-0.45, 0.92, 0.07, 0.06, 2.2), (-0.38, 0.95, 0.15, 0.1, 2.4), (-0.18, 0.97, 0.17, 0.12, 2.6),
                   (0.0, 0.93, 0.15, 0.1, 2.4), (0.06, 0.89, 0.1, 0.07, 2.2)], segs=22), 'paint')
    body.add(box(-0.13, 0.13, 0.1, 0.38, 0.6, 0.8, bevel=0.04), 'paint')
    body.add(loft([(0.02, 0.88, 0.1, 0.04, 2.4), (0.12, 0.9, 0.14, 0.06, 2.8), (0.45, 0.92, 0.14, 0.06, 2.8),
                   (0.62, 0.93, 0.12, 0.05, 2.6), (0.7, 0.93, 0.08, 0.035, 2.2)], segs=20), 'seat')
    body.add(loft([(0.5, 0.86, 0.12, 0.05, 2.4), (0.75, 0.88, 0.1, 0.05, 2.4), (0.9, 0.9, 0.06, 0.04, 2.2)], segs=16), 'paint')
    body.add(box(-0.06, 0.06, 0.88, 0.92, 0.85, 0.9, bevel=0.01), 'lamp_red')
    body.add(loft([(0.68, 0.72, 0.07, 0.02), (0.85, 0.66, 0.08, 0.02), (0.98, 0.58, 0.07, 0.02)], segs=12), 'trim_black')
    body.add(box(-0.09, 0.09, 0.96, 0.97, 0.5, 0.6), 'plate')
    for s in (1, -1):
        body.add(tube((s * 0.05, 0.9, 0.78), (s * 0.15, 0.92, 0.78), 0.008, 5), 'trim_black')
        body.add(box(s * 0.16 - 0.03, s * 0.16 + 0.03, 0.9, 0.95, 0.76, 0.8), 'lamp_amber')
    # exhaust: header under the engine to an upswept silencer on the right
    body.add(path([(-0.04, -0.28, 0.5), (-0.06, -0.24, 0.24), (-0.12, 0.05, 0.22), (-0.16, 0.35, 0.36)], 0.022), 'chrome')
    body.add(loft([(0.3, 0.33, 0.045, 0.045, 2, -0.17), (0.38, 0.37, 0.055, 0.055, 2, -0.17), (0.72, 0.5, 0.05, 0.05, 2, -0.17),
                   (0.76, 0.52, 0.035, 0.035, 2, -0.17)], segs=14), 'chrome')
    # chain guard, footpegs, rear fender stay
    body.add(box(0.1, 0.13, 0.1, 0.62, 0.3, 0.36), 'trim_black')
    for s in (1, -1):
        body.add(tube((s * 0.12, 0.0, 0.32), (s * 0.22, 0.02, 0.32), 0.014, 6), 'trim_black')
    # steer: forks, front fender, round headlamp with its bucket, bars and mirrors, clocks
    head = Vector((0, -0.52, 0.98))
    for s in (1, -1):
        steer.add(tube((s * 0.08, YF, R), (s * 0.08, -0.56, 0.72), 0.024), 'chrome')
        steer.add(tube((s * 0.08, -0.56, 0.72), (s * 0.08, -0.5, 1.0), 0.03), 'trim_black')
        steer.add(box(s * 0.11 - 0.02, s * 0.11 + 0.02, -0.66, -0.62, 0.9, 0.93), 'lamp_amber')
    steer.add(loft([(-0.82, 0.48, 0.05, 0.03), (-0.72, 0.6, 0.065, 0.03), (-0.56, 0.62, 0.065, 0.03), (-0.46, 0.55, 0.05, 0.03)], segs=12), 'paint')
    steer.add(loft([(-0.55, 0.93, 0.09, 0.09), (-0.62, 0.93, 0.1, 0.1), (-0.66, 0.93, 0.095, 0.095)], segs=20), 'chrome')
    steer.add(disc((0, -0.665, 0.93), 'y', 0.085, 0.01, 20), 'lamp_white')
    steer.add(disc((0, -0.48, 1.06), 'z', 0.06, 0.04, 16), 'trim_black')
    steer.add(path([(-0.36, -0.42, 1.1), (-0.2, -0.47, 1.07), (0.2, -0.47, 1.07), (0.36, -0.42, 1.1)], 0.012), 'chrome')
    for s in (1, -1):
        steer.add(tube((s * 0.28, -0.44, 1.09), (s * 0.38, -0.415, 1.1), 0.019), 'seat')
        steer.add(tube((s * 0.18, -0.46, 1.08), (s * 0.24, -0.47, 1.3), 0.007, 5), 'chrome')
        steer.add(disc((s * 0.24, -0.48, 1.32), 'y', 0.05, 0.02, 14), 'trim_black')
    body.build(N + 'body')
    steer.build(N + 'steer', origin=head)
    wheel(N + 'wheel_f', YF, R, 0.09, spoked=True)
    wheel(N + 'wheel_r', YR, R, 0.11, spoked=True)


scooter()
bike()

tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    me = ob.evaluated_get(dg).data
    me.calc_loop_triangles()
    tris += len(me.loop_triangles)
print(f'MOTO STATS tris={tris} objects={len(scene.objects)}')
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True, export_yup=True)
print('MOTO OK ->', OUT)
