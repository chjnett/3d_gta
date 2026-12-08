# An original Seoul low-floor city bus (11.2 m, two doors on the kerb side, flush dark glazing, rabbit-ear mirrors,
# roof battery/CNG pod and air-con unit, dual rear wheels), built in Blender from code for the game's traffic.
#   * metres, 1:1 — 11.20 m long, 2.50 m wide, 3.05 m to the roof (3.38 m over the roof pod), 5.60 m wheelbase
#   * front toward -Y, up +Z (glTF export turns it to +z forward, as the game expects), the driver's side is +X
#     and the doors are on -X (right-hand traffic: the kerb)
#   * the livery is two materials, `paint` (the route colour) and `paint2` (the skirt): the game recolours them
#     per route (blue 간선, green 지선, red 광역, yellow 순환), so one file serves every line
#   * named parts: body, glass, door_f / door_m (leaves), wheel_lf / wheel_rf / wheel_lr / wheel_rr (origin on
#     each axle), int_* (the saloon: floor, seats, poles, lights — dropped in the far LOD), det_* (mirrors,
#     wipers, louvres — dropped in the far LOD), lod1_body (a low-poly shell for distance)
#
#   blender -b --factory-startup -P tools/blender/bus.py -- out.glb [out.blend]
#
# The shell is a bevelled box (rounded vertical corners and roof edges, a raked windscreen), made hollow with a
# solidify, then cut with one boolean: rounded-corner window and door openings and the wheel arches. The glass is
# the same shell shrunk 2 cm and intersected with the window cutters, so every pane fits its opening and sits a
# little behind the paint, the way bonded glazing does.
import bpy, bmesh, math, sys
from mathutils import Vector, Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/bus.glb'
BLEND = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

L, W = 11.2, 2.5
HL, HW = L / 2, W / 2
Z0, Z1 = 0.30, 3.05            # underside of the skirt, roof
YF, YR = -3.25, 2.35           # front / rear axle
WR = 0.5                       # wheel radius
TRACK = 1.03                   # half track (wheel centre)
SILL = 0.95                    # livery split: paint2 below
RAKE = 0.13                    # windscreen lean (m, over its height)


# ------------------------------------------------------------------------------------------------ materials

def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


MATS = {}


def mat(name, hexc, rough=0.5, metal=0.0, emit=0.0, alpha=1.0):
    if name in MATS:
        return MATS[name]
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    if emit:
        p.inputs['Emission Color'].default_value = srgb(hexc)
        p.inputs['Emission Strength'].default_value = emit
    if alpha < 1:
        p.inputs['Alpha'].default_value = alpha
        try:
            m.surface_render_method = 'BLENDED'
        except Exception:
            pass
    MATS[name] = m
    return m


M = {
    'paint': mat('paint', 0x2e66c8, 0.25, 0.3),
    'paint2': mat('paint2', 0xdfe6ee, 0.3, 0.2),
    'roof': mat('roof', 0xd9dcdf, 0.55),
    'black': mat('trim_black', 0x0c0c0d, 0.45),
    'grey': mat('trim_grey', 0x3a3d42, 0.6),
    'glass': mat('glass', 0x0e1216, 0.04, alpha=0.4),
    'lamp': mat('lamp_white', 0xf4f6ff, 0.2, emit=3.0),
    'red': mat('lamp_red', 0xe0140c, 0.25, emit=2.0),
    'amber': mat('lamp_amber', 0xff8a10, 0.25, emit=2.0),
    'lens': mat('lens', 0x1a1d21, 0.05, 0.6),
    'chrome': mat('chrome', 0xd6d9de, 0.15, 1.0),
    'tyre': mat('tyre', 0x151515, 0.9),
    'rim': mat('rim', 0xb9bcc0, 0.35, 0.8),
    'well': mat('wheel_well', 0x060606, 0.95),
    'plate': mat('plate', 0xf2c230, 0.5),
    'wall': mat('interior_wall', 0xc9ccd0, 0.8),
    'floor': mat('floor', 0x4a4d52, 0.9),
    'seat': mat('seat', 0x22508c, 0.7),
    'rail': mat('rail', 0xe8b818, 0.45, 0.2),
    'light': mat('interior_light', 0xf2f6ff, 0.4, emit=2.0),
}


# ------------------------------------------------------------------------------------------------ helpers

def link(ob):
    scene.collection.objects.link(ob)
    return ob


def bm_object(name, bm, mats, origin=None, smooth=30):
    me = bpy.data.meshes.new(name)
    if origin is not None:
        bmesh.ops.translate(bm, verts=bm.verts, vec=-Vector(origin))
    bm.to_mesh(me)
    bm.free()
    for m in mats:
        me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = True
    if smooth:
        me.set_sharp_from_angle(angle=math.radians(smooth))
    ob = bpy.data.objects.new(name, me)
    if origin is not None:
        ob.location = Vector(origin)
    return link(ob)


def box_bm(x0, x1, y0, y1, z0, z1, bm=None, mi=0, bevel=0.0, seg=2, axis=None):
    """an axis-aligned box into bm (new one if None); bevel rounds the edges parallel to `axis` ('x','y','z') or
    all edges when axis is None"""
    own = bm is None
    if own:
        bm = bmesh.new()
    tmp = bmesh.new()
    r = bmesh.ops.create_cube(tmp, size=1.0)
    for v in tmp.verts:
        v.co = Vector(((x0 + x1) / 2 + v.co.x * (x1 - x0), (y0 + y1) / 2 + v.co.y * (y1 - y0), (z0 + z1) / 2 + v.co.z * (z1 - z0)))
    if bevel > 0:
        k = {'x': 0, 'y': 1, 'z': 2}.get(axis)
        edges = [e for e in tmp.edges if k is None or abs((e.verts[0].co - e.verts[1].co)[k]) > 1e-6]
        bmesh.ops.bevel(tmp, geom=edges, offset=bevel, segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
    for f in tmp.faces:
        f.material_index = mi
    me = bpy.data.meshes.new('_tmp')
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)
    return bm


def cyl_bm(a, b, r, bm, mi=0, segs=12, cap=True):
    """a cylinder from point a to point b"""
    a, b = Vector(a), Vector(b)
    d = b - a
    q = d.to_track_quat('Z', 'Y')
    tmp = bmesh.new()
    bmesh.ops.create_cone(tmp, cap_ends=cap, segments=segs, radius1=r, radius2=r, depth=d.length)
    mtx = Matrix.Translation((a + b) / 2) @ q.to_matrix().to_4x4()
    bmesh.ops.transform(tmp, matrix=mtx, verts=tmp.verts)
    for f in tmp.faces:
        f.material_index = mi
    me = bpy.data.meshes.new('_tmp')
    tmp.to_mesh(me)
    tmp.free()
    bm.from_mesh(me)
    bpy.data.meshes.remove(me)


def apply_modifiers(ob):
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    old = ob.data
    ob.modifiers.clear()
    ob.data = me
    bpy.data.meshes.remove(old)


def rake_y(y, z):
    """front face leans back above the bumper; the rear leans in a little"""
    t = min(1.0, max(0.0, (z - 0.9) / (Z1 - 0.9)))
    if y < -HL + 0.6:
        return y + RAKE * t * t * 0.6 + RAKE * t * 0.4
    if y > HL - 0.6:
        return y - 0.05 * t
    return y


def front_y(z, x=0.0):
    """the outer surface's y at the front, height z (on the flat part of the face)"""
    return rake_y(-HL, z)


# ------------------------------------------------------------------------------------------------ the shell

def shell_bm():
    bm = bmesh.new()
    bmesh.ops.create_cube(bm, size=1.0)
    for v in bm.verts:
        v.co = Vector((v.co.x * W, v.co.y * L, Z0 + (v.co.z + 0.5) * (Z1 - Z0)))
    vert = [e for e in bm.edges if abs(e.verts[0].co.z - e.verts[1].co.z) > 0.1]
    bmesh.ops.bevel(bm, geom=vert, offset=0.26, segments=7, profile=0.5, affect='EDGES', clamp_overlap=True)
    bm.faces.ensure_lookup_table()
    top = max(bm.faces, key=lambda f: f.calc_center_median().z)
    bmesh.ops.bevel(bm, geom=list(top.edges), offset=0.2, segments=6, profile=0.5, affect='EDGES', clamp_overlap=True)
    bm.faces.ensure_lookup_table()
    bot = min(bm.faces, key=lambda f: f.calc_center_median().z)
    bmesh.ops.bevel(bm, geom=list(bot.edges), offset=0.04, segments=2, profile=0.5, affect='EDGES', clamp_overlap=True)
    # horizontal cuts: the livery split, the rake's hinge, the window band, so faces can take materials and lean
    for z in (0.55, 0.9, SILL, 1.12, 1.6, 2.1, 2.7):
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, 0, z), plane_no=(0, 0, 1))
    # and across the length, so the long sides take the rake's bend and the arches cut clean
    for y in (-HL + 0.6, -4.6, -3.8, -2.6, -1.0, 1.0, 1.7, 3.0, HL - 0.6):
        geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
        bmesh.ops.bisect_plane(bm, geom=geom, plane_co=(0, y, 0), plane_no=(0, 1, 0))
    for v in bm.verts:
        v.co.y = rake_y(v.co.y, v.co.z)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    return bm


def livery(f):
    c, n = f.calc_center_median(), f.normal
    if n.z > 0.75 and c.z > Z1 - 0.15:
        return 2          # roof
    if c.z < SILL:
        return 1          # skirt
    return 0


body_bm = shell_bm()
lod_bm = body_bm.copy()
for f in body_bm.faces:
    f.material_index = livery(f)
body = bm_object('body', body_bm, [M['paint'], M['paint2'], M['roof'], M['black'], M['well'], M['wall']])
sol = body.modifiers.new('solid', 'SOLIDIFY')
sol.thickness = 0.06
sol.offset = -1
sol.use_even_offset = True
sol.material_offset = 5          # inner faces -> interior_wall (index 0..2 + 5 clamps to the last slot)
apply_modifiers(body)
# the solidify offsets every inner face's slot; anything past the list lands on the last (interior_wall)
for p in body.data.polygons:
    if p.material_index > 5:
        p.material_index = 5

# a low-poly shell for distance: same outline, no openings (windows painted dark)
for f in lod_bm.faces:
    c = f.calc_center_median()
    side_band = 1.12 < c.z < 2.7 and abs(f.normal.x) > 0.7 and -HL + 0.4 < c.y < HL - 0.4
    front_band = 0.9 < c.z < 2.98 and f.normal.y < -0.6
    f.material_index = 3 if (side_band or front_band) else livery(f)
lod1 = bm_object('lod1_body', lod_bm, [M['paint'], M['paint2'], M['roof'], M['glass']])


# ------------------------------------------------------------------------------------------------ openings

def rounded_cutter(bm, x0, x1, y0, y1, z0, z1, r=0.08, mi=3):
    """a box with rounded corners in its side view (edges along x are rounded)"""
    box_bm(x0, x1, y0, y1, z0, z1, bm, mi, bevel=r, seg=3, axis='x')


SIDE_P = [(-4.05, -2.75), (-2.65, -1.2), (-1.1, 0.4), (0.5, 1.95), (2.05, 3.5), (3.6, 4.95)]     # +X (driver's side)
KERB_P = [(-4.05, -2.75), (-2.65, -1.2), (-1.1, 0.1), (1.6, 3.05), (3.15, 4.95)]                  # -X, between the doors
DOOR_F = (-5.22, -4.12)
DOOR_M = (0.22, 1.48)
DRIVER = (-5.22, -4.15)
WIN_Z = (1.16, 2.64)

cut_bm = bmesh.new()
glass_cut = bmesh.new()
for pz in SIDE_P:
    z0 = 1.42 if pz[0] > 3.5 else WIN_Z[0]
    for bmx in (cut_bm, glass_cut):
        rounded_cutter(bmx, 0.9, 1.6, pz[0], pz[1], z0, WIN_Z[1])
for pz in KERB_P:
    z0 = 1.42 if pz[0] > 3.5 else WIN_Z[0]
    for bmx in (cut_bm, glass_cut):
        rounded_cutter(bmx, -1.6, -0.9, pz[0], pz[1], z0, WIN_Z[1])
# driver's window, larger and lower
for bmx in (cut_bm, glass_cut):
    rounded_cutter(bmx, 0.9, 1.6, DRIVER[0], DRIVER[1], 0.98, WIN_Z[1])
# the windscreen wraps a little round the corners; the destination sign sits behind its top
for bmx in (cut_bm, glass_cut):
    rounded_cutter(bmx, -1.13, 1.13, -HL - 0.4, -HL + 0.42, 0.86, 2.97, r=0.1)
# rear window over the engine bay
for bmx in (cut_bm, glass_cut):
    rounded_cutter(bmx, -0.98, 0.98, HL - 0.4, HL + 0.4, 2.02, 2.82, r=0.1)
# doors: openings down to the floor
for (y0, y1) in (DOOR_F, DOOR_M):
    rounded_cutter(cut_bm, -1.6, -0.9, y0, y1, 0.33, 2.68, r=0.06)


def arch(bm, y, r, x_in, mi=4):
    for s in (1, -1):
        a, b = (s * x_in, y, WR), (s * 1.6, y, WR)
        cyl_bm(a, b, r, bm, mi, segs=40)


arch(cut_bm, YF, 0.62, 0.62)
arch(cut_bm, YR, 0.63, 0.5)
cutter = bm_object('cutter', cut_bm, [M['paint'], M['paint2'], M['roof'], M['black'], M['well']], smooth=0)
cutter.hide_render = True
boolean = body.modifiers.new('openings', 'BOOLEAN')
boolean.operation = 'DIFFERENCE'
boolean.solver = 'EXACT'
boolean.object = cutter
boolean.use_self = True        # without it the exact solver fills the hollow shell back in
try:
    boolean.material_mode = 'TRANSFER'
except Exception:
    pass
apply_modifiers(body)
bpy.data.objects.remove(cutter)
body.data.set_sharp_from_angle(angle=math.radians(32))

# glass: the outer surface pulled in 2 cm, given 1.5 cm thickness, intersected with the window cutters
gb = shell_bm()
for v in gb.verts:
    v.co -= v.normal * 0.02
glass = bm_object('glass', gb, [M['glass']])
gs = glass.modifiers.new('solid', 'SOLIDIFY')
gs.thickness = 0.015
gs.offset = -1
apply_modifiers(glass)
gcut = bm_object('gcut', glass_cut, [M['glass']], smooth=0)
gi = glass.modifiers.new('fit', 'BOOLEAN')
gi.operation = 'INTERSECT'
gi.solver = 'EXACT'
gi.object = gcut
gi.use_self = True
apply_modifiers(glass)
bpy.data.objects.remove(gcut)
for p in glass.data.polygons:
    p.material_index = 0
glass.data.set_sharp_from_angle(angle=math.radians(30))


# ------------------------------------------------------------------------------------------------ doors

def door(name, y0, y1):
    """two glazed leaves in a black frame, 5 cm in from the side"""
    bm = bmesh.new()
    x = -HW + 0.05
    mid = (y0 + y1) / 2
    for a, b in ((y0 + 0.02, mid - 0.01), (mid + 0.01, y1 - 0.02)):
        t = 0.06
        box_bm(x - 0.03, x + 0.01, a, b, 0.36, 0.36 + t, bm, 0)                # bottom rail
        box_bm(x - 0.03, x + 0.01, a, b, 2.6 - t, 2.6, bm, 0)                  # top rail
        box_bm(x - 0.03, x + 0.01, a, a + t, 0.36, 2.6, bm, 0)                  # stiles
        box_bm(x - 0.03, x + 0.01, b - t, b, 0.36, 2.6, bm, 0)
        box_bm(x - 0.03, x + 0.01, a, b, 1.02, 1.08, bm, 0)                    # mid rail
        box_bm(x - 0.022, x - 0.008, a + t, b - t, 0.36 + t, 2.6 - t, bm, 1)   # glass
        box_bm(x - 0.06, x - 0.03, (a + b) / 2 - 0.015, (a + b) / 2 + 0.015, 1.1, 1.9, bm, 2)  # grab handle
    box_bm(x - 0.02, x + 0.02, mid - 0.012, mid + 0.012, 0.36, 2.6, bm, 0)    # rubber seal between leaves
    # the step and threshold, bright yellow edge
    box_bm(-HW + 0.02, -HW + 0.4, y0, y1, 0.3, 0.36, bm, 3)
    box_bm(-HW + 0.02, -HW + 0.06, y0, y1, 0.355, 0.365, bm, 4)
    return bm_object(name, bm, [M['black'], M['glass'], M['rail'], M['floor'], M['rail']], smooth=0)


door('door_f', *DOOR_F)
door('door_m', *DOOR_M)


# ------------------------------------------------------------------------------------------------ front and rear

det = bmesh.new()      # far-LOD-droppable details
ext = bmesh.new()      # exterior trim kept at every distance
EXT_M = [M['black'], M['grey'], M['lamp'], M['red'], M['amber'], M['lens'], M['plate'], M['chrome'], M['well']]
E = {k: i for i, k in enumerate(['black', 'grey', 'lamp', 'red', 'amber', 'lens', 'plate', 'chrome', 'well'])}

# bumpers: dark grey, wrapping the corners
box_bm(-HW - 0.02, HW + 0.02, -HL - 0.08, -HL + 0.4, 0.26, 0.56, ext, E['grey'], bevel=0.26, seg=6, axis='z')
box_bm(-HW - 0.02, HW + 0.02, HL - 0.4, HL + 0.08, 0.26, 0.56, ext, E['grey'], bevel=0.26, seg=6, axis='z')
# headlamps in the front corners: a black housing, two lamps and an amber turn strip
for s in (1, -1):
    yf = -HL - 0.012
    box_bm(s * 0.68, s * 1.13, yf - 0.01, yf + 0.04, 0.6, 0.86, ext, E['black'], bevel=0.04, seg=2, axis='y') if s > 0 else \
        box_bm(s * 1.13, s * 0.68, yf - 0.01, yf + 0.04, 0.6, 0.86, ext, E['black'], bevel=0.04, seg=2, axis='y')
    for cx in (0.8, 0.99):
        cyl_bm((s * cx, yf + 0.0, 0.74), (s * cx, yf - 0.025, 0.74), 0.07, ext, E['lamp'], segs=16)
    xa, xb = sorted((s * 0.7, s * 1.1))
    box_bm(xa, xb, yf - 0.025, yf, 0.62, 0.655, ext, E['amber'])
    # daytime-running strip under the windscreen
    xa, xb = sorted((s * 0.45, s * 1.05))
    box_bm(xa, xb, front_y(0.95) - 0.012, front_y(0.95) + 0.01, 0.9, 0.925, ext, E['lamp'])
# number plate (commercial plates are yellow), front and rear
box_bm(-0.26, 0.26, -HL - 0.1, -HL - 0.07, 0.34, 0.5, ext, E['plate'])
box_bm(-0.26, 0.26, HL + 0.07, HL + 0.1, 0.62, 0.78, ext, E['plate'])
# tail lamp clusters up the rear corners: reverse, amber, red
for s in (1, -1):
    xa, xb = sorted((s * 0.96, s * 1.17))
    yr = HL + 0.008
    box_bm(xa, xb, yr - 0.03, yr + 0.015, 0.62, 1.62, ext, E['black'], bevel=0.03, seg=2, axis='y')
    box_bm(xa + 0.02, xb - 0.02, yr, yr + 0.025, 0.66, 0.8, ext, E['lamp'])
    box_bm(xa + 0.02, xb - 0.02, yr, yr + 0.025, 0.84, 1.0, ext, E['amber'])
    box_bm(xa + 0.02, xb - 0.02, yr, yr + 0.025, 1.04, 1.58, ext, E['red'])
    # high marker lamps on the rear roof corners, amber clearance lamps along the sides
    box_bm(xa + 0.04, xb - 0.04, HL - 0.05 - 0.02, HL - 0.02, 2.86, 2.92, ext, E['red'])
    for y in (-3.6, -1.2, 1.2, 3.6):
        xs = s * (HW + 0.004)
        xa2, xb2 = sorted((xs, xs + s * 0.015))
        box_bm(xa2, xb2, y - 0.06, y + 0.06, 2.82, 2.86, ext, E['amber'])
    # side reflectors low on the skirt
    for y in (-1.5, 4.0):
        xs = s * (HW + 0.004)
        xa2, xb2 = sorted((xs, xs + s * 0.012))
        box_bm(xa2, xb2, y - 0.08, y + 0.08, 0.5, 0.55, ext, E['amber'])
# front clearance lamps on the roof edge
for s in (1, -1):
    cyl_bm((s * 0.95, front_y(2.95) + 0.02, 3.0), (s * 0.95, front_y(2.95) - 0.02, 3.0), 0.035, ext, E['amber'], segs=10)
# engine louvres on the rear: horizontal black slats
for k in range(9):
    z = 0.95 + k * 0.1
    box_bm(-0.72, 0.72, HL - 0.002, HL + 0.018, z, z + 0.045, det, E['black'])
box_bm(-0.76, 0.76, HL - 0.01, HL + 0.005, 0.9, 1.85, ext, E['black'])
# wheel-well liners: black half drums closing the arches from inside
for (y, r, xi) in ((YF, 0.62, 0.62), (YR, 0.63, 0.5)):
    for s in (1, -1):
        segs = 20
        tmp = bmesh.new()
        ring_o, ring_i = [], []
        for k in range(segs + 1):
            a = math.pi * k / segs
            yy, zz = y + math.cos(a) * r, WR + math.sin(a) * r
            ring_o.append(tmp.verts.new((s * (HW - 0.06), yy, zz)))
            ring_i.append(tmp.verts.new((s * xi, yy, zz)))
        for k in range(segs):
            f = tmp.faces.new((ring_o[k], ring_o[k + 1], ring_i[k + 1], ring_i[k]))
            f.material_index = E['well']
        cap = tmp.faces.new([ring_i[k] for k in range(segs + 1)])
        cap.material_index = E['well']
        me = bpy.data.meshes.new('_tmp'); tmp.to_mesh(me); tmp.free(); ext.from_mesh(me); bpy.data.meshes.remove(me)
        # a black rubber lip round the arch
        lip = bmesh.new()
        ro, ri = [], []
        for k in range(segs + 1):
            a = math.pi * k / segs
            ro.append(lip.verts.new((s * (HW + 0.012), y + math.cos(a) * (r + 0.07), WR + math.sin(a) * (r + 0.07))))
            ri.append(lip.verts.new((s * (HW + 0.012), y + math.cos(a) * (r - 0.005), WR + math.sin(a) * (r - 0.005))))
        for k in range(segs):
            f = lip.faces.new((ro[k], ro[k + 1], ri[k + 1], ri[k]) if s > 0 else (ri[k], ri[k + 1], ro[k + 1], ro[k]))
            f.material_index = E['black']
        me = bpy.data.meshes.new('_tmp'); lip.to_mesh(me); lip.free(); ext.from_mesh(me); bpy.data.meshes.remove(me)

# rabbit-ear mirrors: arms from the roof's front corners reaching forward and down, the heads ahead of the glass
for s in (1, -1):
    yr = front_y(2.9)
    a = (s * 1.08, yr + 0.15, 2.93)
    b = (s * 1.24, yr - 0.45, 2.98)
    c = (s * 1.32, yr - 0.62, 2.7)
    d = (s * 1.34, yr - 0.64, 2.32)
    for p, q in ((a, b), (b, c), (c, d)):
        cyl_bm(p, q, 0.022, det, E['black'], segs=8)
    xa, xb = sorted((s * 1.28, s * 1.42))
    box_bm(xa, xb, yr - 0.72, yr - 0.6, 1.88, 2.34, det, E['black'], bevel=0.03, seg=2)
    xa, xb = sorted((s * 1.29, s * 1.41))
    box_bm(xa, xb, yr - 0.605, yr - 0.595, 1.92, 2.3, det, E['chrome'])
# wipers parked along the bottom of the windscreen
for cx in (-0.45, 0.55):
    cyl_bm((cx - 0.45, front_y(0.95) - 0.03, 0.97), (cx + 0.45, front_y(1.0) - 0.03, 1.0), 0.012, det, E['black'], segs=6)

ext_ob = bm_object('trim', ext, EXT_M, smooth=35)
det_ob = bm_object('det_trim', det, EXT_M, smooth=35)


# ------------------------------------------------------------------------------------------------ roof

roof = bmesh.new()
# the battery / CNG pod: a long rounded box most of the roof's length, and the air-con unit behind it
box_bm(-0.95, 0.95, -3.4, 1.6, Z1 - 0.05, Z1 + 0.3, roof, 0, bevel=0.12, seg=4)
box_bm(-0.85, 0.85, 1.9, 3.9, Z1 - 0.05, Z1 + 0.27, roof, 0, bevel=0.1, seg=3)
for k in range(5):     # air-con grille slots
    y = 2.1 + k * 0.33
    box_bm(-0.7, 0.7, y, y + 0.16, Z1 + 0.27, Z1 + 0.28, roof, 1)
box_bm(-0.4, 0.4, -4.6, -3.9, Z1 - 0.02, Z1 + 0.06, roof, 0, bevel=0.03, seg=2)     # roof hatch
box_bm(-0.4, 0.4, 4.2, 4.9, Z1 - 0.02, Z1 + 0.06, roof, 0, bevel=0.03, seg=2)
bm_object('roof_units', roof, [M['roof'], M['grey']], smooth=35)


# ------------------------------------------------------------------------------------------------ the saloon

sal = bmesh.new()
SAL_M = [M['floor'], M['seat'], M['rail'], M['light'], M['black'], M['grey']]
FI = 0.36                                                  # floor height (low floor)
box_bm(-HW + 0.07, HW - 0.07, -HL + 0.35, HL - 0.3, 0.3, FI, sal, 0)
box_bm(-HW + 0.07, HW - 0.07, 3.0, HL - 0.3, FI, 0.72, sal, 0)          # the raised rear over the engine
box_bm(-HW + 0.12, HW - 0.12, -HL + 0.2, -HL + 0.6, FI, 1.02, sal, 4, bevel=0.05, seg=2)   # dashboard


def seat(x, y, z):
    box_bm(x - 0.21, x + 0.21, y - 0.22, y + 0.2, z + 0.38, z + 0.46, sal, 1, bevel=0.03, seg=1)
    box_bm(x - 0.21, x + 0.21, y + 0.16, y + 0.24, z + 0.44, z + 1.02, sal, 1, bevel=0.03, seg=1)
    box_bm(x - 0.03, x + 0.03, y - 0.05, y + 0.05, z, z + 0.38, sal, 5)


seat(0.72, -4.6, FI)                                       # the driver's
def over_arch(y):
    return YF - 0.75 < y < YF + 0.75 or YR - 0.75 < y < YR + 0.75


# seats over the wheels stand on plinths that box the arches in
for y0, y1 in ((YF - 0.7, YF + 0.7), (YR - 0.7, YR + 0.7)):
    for s in (1, -1):
        xa, xb = sorted((s * 0.34, s * (HW - 0.07)))
        box_bm(xa, xb, y0, y1, FI, 1.16, sal, 5)
for y in (-3.5, -2.7, -1.9, -1.1, -0.3, 0.5, 1.3, 2.1):
    zf = 1.16 if over_arch(y) else FI
    seat(1.0, y, zf); seat(0.56, y, zf)
for y in (-3.5, -2.7, -1.9, -1.1, 1.9, 2.7):
    zf = 1.16 if over_arch(y) else FI
    seat(-1.0, y, zf)
for y in (3.3, 4.1, 4.85):
    for x in (1.0, 0.56, 0.12, -0.56, -1.0):
        seat(x, y, 0.72)
# poles and roof rails (Seoul buses paint them yellow), a light strip down each side of the ceiling
for y in (-3.9, -2.3, -0.7, 0.9, 2.5):
    for x in (0.3, -0.3):
        cyl_bm((x, y, FI), (x, y, Z1 - 0.06), 0.02, sal, 2, segs=8)
for x in (0.45, -0.45):
    cyl_bm((x, -4.2, 2.55), (x, 4.6, 2.55), 0.018, sal, 2, segs=8)
    box_bm(x - 0.08 if x > 0 else x - 0.08, x + 0.08, -4.8, 4.9, Z1 - 0.08, Z1 - 0.06, sal, 3)
bm_object('int_saloon', sal, SAL_M, smooth=0)


# ------------------------------------------------------------------------------------------------ wheels

def revolve(bm, profile, mi, segs=30, x_sign=1):
    """surface of revolution about the x axis; profile: (x, r) pairs, x along the axle (outward positive)"""
    rings = []
    for (px, pr) in profile:
        ring = []
        for k in range(segs):
            a = 2 * math.pi * k / segs
            ring.append(bm.verts.new((x_sign * px, math.cos(a) * pr, math.sin(a) * pr)))
        rings.append(ring)
    for i in range(len(rings) - 1):
        for k in range(segs):
            k2 = (k + 1) % segs
            q = (rings[i][k], rings[i][k2], rings[i + 1][k2], rings[i + 1][k])
            f = bm.faces.new(q if x_sign > 0 else q[::-1])
            f.material_index = mi


TYRE = [(-0.14, 0.29), (-0.15, 0.38), (-0.142, 0.45), (-0.118, 0.488), (-0.08, 0.5), (0.08, 0.5), (0.118, 0.488),
        (0.142, 0.45), (0.15, 0.38), (0.14, 0.29)]


def wheel_bm(rear, x_sign):
    bm = bmesh.new()
    offsets = (0.0, -0.3) if rear else (0.0,)
    for o in offsets:
        revolve(bm, [(o + px, pr) for px, pr in TYRE], 0, segs=30, x_sign=x_sign)
    # the outer rim: flange, a dished steel disc with ten studs and a hub cap
    if rear:   # dual: the outer disc is dished inward toward the inner wheel
        rim = [(0.14, 0.29), (0.12, 0.285), (0.08, 0.27), (0.03, 0.22), (0.01, 0.2), (0.01, 0.12), (0.04, 0.1),
               (0.06, 0.07), (0.065, 0.001)]
    else:
        rim = [(0.14, 0.29), (0.12, 0.285), (0.1, 0.27), (0.07, 0.22), (0.06, 0.2), (0.06, 0.12), (0.08, 0.1),
               (0.1, 0.07), (0.105, 0.001)]
    revolve(bm, rim, 1, segs=30, x_sign=x_sign)
    # the inner side's flange closes the tyre bead
    revolve(bm, [(-0.14 + offsets[-1], 0.29), (-0.12 + offsets[-1], 0.27), (-0.12 + offsets[-1], 0.001)], 1, segs=20, x_sign=x_sign)
    xs = rim[5][0]
    for k in range(10):
        a = 2 * math.pi * k / 10
        cy, cz = math.cos(a) * 0.16, math.sin(a) * 0.16
        cyl_bm((x_sign * xs, cy, cz), (x_sign * (xs + 0.035), cy, cz), 0.018, bm, 2, segs=6)
    # hand holes in the disc
    for k in range(5):
        a = 2 * math.pi * (k + 0.5) / 5
        cy, cz = math.cos(a) * 0.235, math.sin(a) * 0.235
        cyl_bm((x_sign * (xs - 0.02 + (0.03 if not rear else 0.01)), cy, cz), (x_sign * (xs + 0.035 + (0.03 if not rear else 0.01)), cy, cz), 0.035, bm, 3, segs=10)
    return bm


for name, y, rear, s in (('wheel_lf', YF, False, 1), ('wheel_rf', YF, False, -1), ('wheel_lr', YR, True, 1), ('wheel_rr', YR, True, -1)):
    bm = wheel_bm(rear, s)
    bmesh.ops.translate(bm, verts=bm.verts, vec=Vector((s * TRACK, y, WR)))
    bm_object(name, bm, [M['tyre'], M['rim'], M['chrome'], M['well']], origin=(s * TRACK, y, WR), smooth=40)


# ------------------------------------------------------------------------------------------------ export

for ob in scene.objects:
    if ob.type == 'MESH':
        ob.data.update()
tris = 0
dg = bpy.context.evaluated_depsgraph_get()
for ob in scene.objects:
    if ob.type == 'MESH' and not ob.hide_render:
        me = ob.evaluated_get(dg).data
        me.calc_loop_triangles()
        tris += len(me.loop_triangles)
d = body.dimensions
print(f'BUS STATS tris={tris} size={d.x:.3f}x{d.y:.3f}x{d.z:.3f} objects={len(scene.objects)}')
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True, export_yup=True)
print('BUS OK ->', OUT)
