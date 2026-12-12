# The hero in the outfit of the second character sheet: olive bomber jacket with dark ribbed collar, cuffs and
# hem, black graphic tee, silver chain with a tag, mid-wash jeans, grey high-top sneakers with white soles,
# a short crop instead of the high top. Starts from tools/blender/hero.blend (built by hero.py) and edits it.
#
#   /Applications/Blender.app/Contents/MacOS/Blender -b tools/blender/hero.blend -P tools/blender/hero_bomber.py -- \
#       out.glb [out.blend]
import bpy, bmesh, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
OUT = argv[0] if argv else '/tmp/hero_bomber.glb'
BLEND = argv[1] if len(argv) > 1 else None
scene = bpy.context.scene
O = bpy.data.objects


def srgb(h):
    c = [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255]
    return [v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4 for v in c] + [1.0]


def recolor(name, hexc, rough=None, metal=None):
    m = bpy.data.materials[name]
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(hexc)
    if rough is not None:
        p.inputs['Roughness'].default_value = rough
    if metal is not None:
        p.inputs['Metallic'].default_value = metal
    return m


def new_mat(name, hexc, rough=0.6, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes['Principled BSDF']
    p.inputs['Base Color'].default_value = srgb(hexc)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    return m


def set_mat(ob, m):
    ob.data.materials.clear()
    ob.data.materials.append(m)


def world_verts(ob):
    mw = ob.matrix_world
    return [mw @ v.co for v in ob.data.vertices]


def add_mesh(name, verts, faces, m, parent=None):
    me = bpy.data.meshes.new(name)
    me.from_pydata(verts, [], faces)
    me.validate()
    me.materials.append(m)
    for p in me.polygons:
        p.use_smooth = True
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    if parent:
        ob.parent = parent
        ob.matrix_parent_inverse = parent.matrix_world.inverted()
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(me); bm.free()
    return ob


def band(name, ob, m, z_from_bottom=0.0, height=0.05, grow=1.10, ribs=0, segs=32):
    """a ribbed knit band hugging the lowest ring of ob's vertices"""
    vs = world_verts(ob)
    zmin = min(v.z for v in vs)
    ring = [v for v in vs if v.z < zmin + 0.02 + z_from_bottom]
    c = sum(ring, Vector()) / len(ring)
    rx = max(abs(v.x - c.x) for v in ring) * grow
    ry = max(abs(v.y - c.y) for v in ring) * grow
    verts, faces = [], []
    levels = [zmin + z_from_bottom - 0.004, zmin + z_from_bottom + height]
    for z in levels:
        for k in range(segs):
            a = 2 * math.pi * k / segs
            bump = 1.0 + (0.025 if ribs and k % 2 else 0.0)
            verts.append(Vector((c.x + rx * math.cos(a) * bump, c.y + ry * math.sin(a) * bump, z)))
    for k in range(segs):
        k2 = (k + 1) % segs
        faces.append((k, k2, segs + k2, segs + k))
    # inner wall so the band reads as a thick cuff from below
    base = len(verts)
    for z in levels:
        for k in range(segs):
            a = 2 * math.pi * k / segs
            verts.append(Vector((c.x + rx * 0.86 * math.cos(a), c.y + ry * 0.86 * math.sin(a), z)))
    for k in range(segs):
        k2 = (k + 1) % segs
        faces.append((base + k, base + segs + k, base + segs + k2, base + k2))
        faces.append((k, segs * 0 + base + k, base + k2, k2))                     # bottom rim
        faces.append((segs + k, segs + k2, base + segs + k2, base + segs + k))    # top rim
    return add_mesh(name, verts, faces, m, parent=ob.parent)


# ---------------------------------------------------------------- materials
olive = new_mat('bomber_olive', 0x5d6040, 0.82)
olive_dk = new_mat('bomber_olive_dark', 0x464930, 0.85)
knit = new_mat('bomber_knit', 0x26281f, 0.9)
belt = new_mat('belt', 0x15120f, 0.6)
sneaker = new_mat('sneaker', 0x8f9297, 0.65)
recolor('tee', 0x1b1b1d, 0.85)
recolor('jeans', 0x39414f, 0.9)
recolor('jeansDark', 0x2a313c, 0.9)
recolor('sole', 0xe9e8e4, 0.7)
recolor('lace', 0xdedcd6, 0.7)
recolor('gold', 0xc9ccd2, 0.25, 1.0)          # chain and wrist pieces turn silver
recolor('boot', 0x8f9297, 0.65)                 # high-top sneaker upper

# jacket shell olive, biker-only details removed
for n in ('torso__jacket', 'armL__sleeve', 'armR__sleeve'):
    set_mat(O[n], olive)
set_mat(O['torso__collar'], knit)
set_mat(O['torso__belt'], belt)
for n in ('torso__panel-1', 'torso__panel1', 'torso__yoke'):
    set_mat(O[n], olive_dk)
for n in ('torso__epaulette-1', 'torso__epaulette1', 'torso__estud-1', 'torso__estud1', 'torso__stud-1',
          'torso__stud1', 'torso__lapel-1', 'torso__lapel1', 'torso__chestzip', 'armL__cuffzip', 'armR__cuffzip'):
    bpy.data.objects.remove(O[n], do_unlink=True)

# ribbed cuffs and hem
band('armL__cuff', O['armL__sleeve'], knit, height=0.06, grow=1.06, ribs=1)
band('armR__cuff', O['armR__sleeve'], knit, height=0.06, grow=1.06, ribs=1)
band('torso__hem', O['torso__jacket'], knit, height=0.065, grow=1.03, ribs=1, segs=48)

# utility pocket on the left sleeve (the bomber's zip pocket)
sl = O['armL__sleeve']
vs = world_verts(sl)
ztop = max(v.z for v in vs); zbot = min(v.z for v in vs)
zc = ztop - (ztop - zbot) * 0.30
near = sorted(vs, key=lambda v: abs(v.z - zc))[:16]
c = sum(near, Vector()) / len(near)
out = max(near, key=lambda v: v.x if c.x > 0 else -v.x)
sx = 1 if out.x > c.x else -1
px = out.x + sx * 0.004
pv = [Vector((px, c.y + dy, zc + dz)) for dy, dz in ((-0.035, -0.05), (0.035, -0.05), (0.035, 0.05), (-0.035, 0.05))]
pv += [p + Vector((sx * 0.01, 0, 0)) for p in pv]
pf = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2), (2, 6, 7, 3), (3, 7, 4, 0)]
add_mesh('armL__pocketpatch', pv, pf, olive_dk, parent=sl.parent)

# chest graphic: a grey print panel on the black tee
tee = O['torso__tee']
tv = world_verts(tee)
front = min(v.y for v in tv)
zt0 = min(v.z for v in tv); zt1 = max(v.z for v in tv)
zc = zt0 + (zt1 - zt0) * 0.62
print_m = new_mat('tee_print', 0x6c6d70, 0.9)
gv, gf = [], []
for i, (w, h, dz) in enumerate(((0.07, 0.022, 0.035), (0.05, 0.016, 0.0), (0.075, 0.02, -0.04))):
    b = len(gv)
    y = front - 0.004
    gv += [Vector((-w, y, zc + dz - h)), Vector((w, y, zc + dz - h)), Vector((w, y, zc + dz + h)),
           Vector((-w, y, zc + dz + h))]
    gf.append((b, b + 1, b + 2, b + 3))
add_mesh('torso__print', gv, gf, print_m, parent=tee.parent)

# dog tag on the chain
ch = O['torso__chain']
cv = world_verts(ch)
low = min(cv, key=lambda v: v.z)
tv = [Vector((low.x + dx, low.y - 0.008 + dy, low.z - 0.03 + dz)) for dx in (-0.011, 0.011)
      for dy in (-0.002, 0.002) for dz in (-0.018, 0.018)]
tf = [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)]
add_mesh('torso__tag', tv, tf, bpy.data.materials['gold'], parent=ch.parent)

# short crop: replace the high top with a thin cap of hair lying on the scalp
old = O['head__hair']
hair_m = old.data.materials[0]
bpy.data.objects.remove(old, do_unlink=True)
sk = O['head__skin']
bm = bmesh.new(); bm.from_mesh(sk.data)
bm.transform(sk.matrix_world)
bm.normal_update()
zs = [v.co.z for v in bm.verts]; ys = [v.co.y for v in bm.verts]
zmax, zmin = max(zs), min(zs)
yc, yh = (max(ys) + min(ys)) / 2, (max(ys) - min(ys)) / 2
H = zmax - zmin
dead = []
for f in bm.faces:
    c = f.calc_center_median()
    front = max(0.0, min(1.0, (yc - c.y) / yh))            # 1 at the forehead (front is -Y)
    if c.z < zmax - H * (0.40 - 0.16 * front) or f.normal.z < -0.2:
        dead.append(f)
bmesh.ops.delete(bm, geom=dead, context='FACES')
for v in bm.verts:
    v.co += v.normal * 0.0045
bm.transform(sk.matrix_world.inverted())
me = bpy.data.meshes.new('hair_crop'); bm.to_mesh(me); bm.free()
me.materials.append(hair_m)
for p_ in me.polygons:
    p_.use_smooth = True
crop = bpy.data.objects.new('head__hair', me)
scene.collection.objects.link(crop)
crop.parent = sk.parent
crop.matrix_parent_inverse = sk.matrix_parent_inverse.copy()
crop.matrix_basis = sk.matrix_basis.copy()

bpy.context.view_layer.update()
if BLEND:
    bpy.ops.wm.save_as_mainfile(filepath=BLEND)
bpy.ops.export_scene.gltf(filepath=OUT, export_format='GLB', use_visible=True, export_apply=True)
print('BOMBER OK ->', OUT)
