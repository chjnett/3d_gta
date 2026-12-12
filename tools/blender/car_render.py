# Studio turnaround of the sports car: front three-quarter, side, rear three-quarter, front, top.
#   blender -b tools/blender/car.blend -P tools/blender/car_render.py -- out_prefix [views]
import bpy, math, sys
from mathutils import Vector

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
prefix = argv[0] if argv else '/tmp/car'
only = argv[1].split(',') if len(argv) > 1 else None
scene = bpy.context.scene
for eng in ('BLENDER_EEVEE', 'BLENDER_EEVEE_NEXT', 'BLENDER_WORKBENCH'):
    try:
        scene.render.engine = eng
        break
    except TypeError:
        continue
scene.render.resolution_x, scene.render.resolution_y = 1400, 800
scene.view_settings.view_transform = 'AgX' if 'AgX' in [i.identifier for i in scene.view_settings.bl_rna.properties['view_transform'].enum_items] else 'Filmic'
world = bpy.data.worlds.new('w'); scene.world = world
world.use_nodes = True
nt = world.node_tree
bg = nt.nodes['Background']
grad = nt.nodes.new('ShaderNodeTexGradient')
coord = nt.nodes.new('ShaderNodeTexCoord')
sep = nt.nodes.new('ShaderNodeSeparateXYZ')
ramp = nt.nodes.new('ShaderNodeValToRGB')
nt.links.new(coord.outputs['Generated'], sep.inputs[0])
nt.links.new(sep.outputs['Z'], ramp.inputs['Fac'])
ramp.color_ramp.elements[0].position = 0.45
ramp.color_ramp.elements[0].color = (0.18, 0.18, 0.19, 1)
ramp.color_ramp.elements[1].position = 0.62
ramp.color_ramp.elements[1].color = (0.95, 0.96, 1.0, 1)
nt.links.new(ramp.outputs['Color'], bg.inputs['Color'])
bg.inputs['Strength'].default_value = 0.9
# floor
me = bpy.data.meshes.new('floor')
me.from_pydata([(-30, -30, 0), (30, -30, 0), (30, 30, 0), (-30, 30, 0)], [], [(0, 1, 2, 3)])
fl = bpy.data.objects.new('floor', me); scene.collection.objects.link(fl)
m = bpy.data.materials.new('floor'); m.use_nodes = True
m.node_tree.nodes['Principled BSDF'].inputs['Base Color'].default_value = (0.32, 0.32, 0.33, 1)
m.node_tree.nodes['Principled BSDF'].inputs['Roughness'].default_value = 0.6
me.materials.append(m)
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN'))
sun.data.energy = 3.0
sun.data.angle = math.radians(8)
sun.rotation_euler = (math.radians(38), math.radians(8), math.radians(-30))
scene.collection.objects.link(sun)
for i, (x, y) in enumerate(((0, -6), (6, 2), (-6, 3))):
    a = bpy.data.objects.new(f'area{i}', bpy.data.lights.new(f'area{i}', 'AREA'))
    a.data.energy = 900; a.data.size = 6
    a.location = (x, y, 5)
    a.rotation_euler = (Vector((0, 0, 0.6)) - a.location).to_track_quat('-Z', 'Y').to_euler()
    scene.collection.objects.link(a)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam'))
scene.collection.objects.link(cam); scene.camera = cam
front = -1 if not bpy.data.objects.get('bumper_f') or bpy.data.objects['bumper_f'].matrix_world.translation.y < 0 else 1
views = {'q3front': ((0.75, -0.95 * front, 0.32), 9.0, 50), 'side': ((1, 0, 0.08), 9.5, 50),
         'q3rear': ((-0.8, 0.9 * front, 0.38), 9.0, 50), 'front': ((0, -front, 0.12), 9.0, 50),
         'top': ((0.001, 0.0, 1), 9.5, 50), 'rear': ((0, front, 0.15), 9.0, 50),
         'wheel': ((1, -0.25 * front, 0.05), 3.2, 50), 'cabin': ((0.6, -0.4 * front, 0.65), 4.2, 50),
         'cockpit': ((0, 1, 0), 1, 22)}
for name, (d, dist, lens) in views.items():
    if only and name not in only:
        continue
    t = Vector((0, 0, 0.55))
    if name == 'wheel':
        t = Vector((0.85, -1.35 * front, 0.36))
    if name == 'cabin':
        t = Vector((0, 0.1 * front, 0.85))
    cam.data.lens = lens
    cam.location = t + Vector(d).normalized() * dist
    cam.rotation_euler = (t - cam.location).to_track_quat('-Z', 'Y').to_euler()
    if name == 'cockpit':
        cam.location = (0.37, 0.18, 1.0)
        cam.rotation_euler = (Vector((0.1, -0.42, 0.68)) - cam.location).to_track_quat('-Z', 'Y').to_euler()
    scene.render.filepath = f'{prefix}-{name}.png'
    bpy.ops.render.render(write_still=True)
print('RENDER OK')
