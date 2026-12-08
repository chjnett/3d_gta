# Preview renders of a vehicle .blend from a few angles on a grey ground (front is -Y).
#   blender -b tools/blender/bus.blend -P tools/blender/vehicle_render.py -- out_prefix [views] [distance] [target_z]
# [prefix: render only objects named with it]
# views: comma list of front3q, rear3q, side, kerb, front, top (default front3q,rear3q)
import bpy, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
prefix = argv[0] if argv else '/tmp/vehicle'
only = argv[1].split(',') if len(argv) > 1 else ['front3q', 'rear3q']
dist = float(argv[2]) if len(argv) > 2 else 16.0
tz = float(argv[3]) if len(argv) > 3 else 1.4
scene = bpy.context.scene
for eng in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE', 'BLENDER_WORKBENCH'):
    try:
        scene.render.engine = eng
        break
    except TypeError:
        continue
scene.render.resolution_x, scene.render.resolution_y = 1100, 700
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.55, 0.62, 0.72, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.8
bpy.ops.mesh.primitive_plane_add(size=80, location=(0, 0, 0))
g = bpy.context.active_object
gm = bpy.data.materials.new('ground'); gm.use_nodes = True
gm.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.18, 0.18, 0.19, 1)
g.data.materials.append(gm)
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.5
sun.rotation_euler = (math.radians(45), math.radians(15), math.radians(-40))
scene.collection.objects.link(sun)
only_prefix = argv[4] if len(argv) > 4 else None
for ob in list(scene.objects):
    if ob.name.startswith('lod1_') or (only_prefix and ob.type == 'MESH' and ob.name != 'Plane' and not ob.name.startswith(only_prefix)):
        ob.hide_render = True
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.lens = 40
scene.collection.objects.link(cam)
scene.camera = cam
views = {'front3q': (-0.7, -1, 0.25), 'rear3q': (0.75, 1, 0.3), 'side': (1, 0, 0.12), 'kerb': (-1, 0, 0.12), 'front': (0, -1, 0.1),
         'top': (0.3, 0.2, 1.5), 'kerb3q': (-1, -0.45, 0.2)}
t = Vector((0, 0, tz))
for name in only:
    dx, dy, dz = views[name]
    d = Vector((dx, dy, dz)).normalized()
    cam.location = t + d * dist
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = f'{prefix}-{name}.png'
    bpy.ops.render.render(write_still=True)
print('RENDER OK')
