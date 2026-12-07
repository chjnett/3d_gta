# Turnaround of the hero, like the character sheet: front, side and back on a grey ground.
#   blender -b tools/blender/hero.blend -P tools/blender/render.py -- out_prefix
import bpy, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
prefix = argv[0] if argv else '/tmp/hero'
scene = bpy.context.scene
for eng in ('BLENDER_EEVEE_NEXT', 'BLENDER_EEVEE', 'BLENDER_WORKBENCH'):
    try:
        scene.render.engine = eng
        break
    except TypeError:
        continue
scene.render.resolution_x, scene.render.resolution_y = 700, 1000
scene.render.film_transparent = False
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
world.node_tree.nodes['Background'].inputs['Color'].default_value = (0.42, 0.42, 0.43, 1)
world.node_tree.nodes['Background'].inputs['Strength'].default_value = 0.9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.2
sun.rotation_euler = (math.radians(50), math.radians(10), math.radians(-35))
scene.collection.objects.link(sun)
fill = bpy.data.objects.new('fill', bpy.data.lights.new('fill', 'SUN'))
fill.data.energy = 1.0
fill.rotation_euler = (math.radians(60), 0, math.radians(150))
scene.collection.objects.link(fill)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
cam.data.lens = 85
scene.collection.objects.link(cam)
scene.camera = cam
target = Vector((0, 0, 0.93))
views = {'front': (0, -1), 'side': (1, 0), 'back': (0, 1), 'face': (0, -1), 'nape': (0.5, 0.87), 'profile': (1, -0.15)}
only = argv[1].split(',') if len(argv) > 1 else None
for name, (dx, dy) in views.items():
    if only and name not in only:
        continue
    if name in ('face', 'nape', 'profile'):
        cam.data.lens = 120
        t = Vector((0, 0, 1.66)); dist = 1.3
    else:
        cam.data.lens = 85
        t = target; dist = 7.2
    cam.location = t + Vector((dx, dy, 0)) * dist + Vector((0, 0, 0.05))
    d = (t - cam.location)
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = f'{prefix}-{name}.png'
    bpy.ops.render.render(write_still=True)
print('RENDER OK')
