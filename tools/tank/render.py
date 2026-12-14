# Look at the C++ tank: import the .glb into an empty scene and render four views into one sheet.
#   blender -b --factory-startup -P tools/tank/render.py -- src/public/models/tank.glb out_dir
import bpy, sys, math, mathutils
argv = sys.argv[sys.argv.index('--') + 1:]
src, out = argv[0], argv[1]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=src)
sc = bpy.context.scene
sc.render.engine = 'BLENDER_EEVEE' if 'BLENDER_EEVEE' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE_NEXT'
sc.render.resolution_x, sc.render.resolution_y = 1000, 620
w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
w.node_tree.nodes['Background'].inputs[0].default_value = (0.55, 0.6, 0.68, 1); w.node_tree.nodes['Background'].inputs[1].default_value = 0.9
sun = bpy.data.objects.new('sun', bpy.data.lights.new('sun', 'SUN')); sc.collection.objects.link(sun)
sun.data.energy = 3.5; sun.rotation_euler = (math.radians(50), 0, math.radians(35))
bpy.ops.mesh.primitive_plane_add(size=60); g = bpy.context.object
gm = bpy.data.materials.new('ground'); gm.use_nodes = True; gm.node_tree.nodes['Principled BSDF'].inputs[0].default_value = (0.32, 0.31, 0.29, 1); g.data.materials.append(gm)
cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); sc.collection.objects.link(cam); sc.camera = cam
# Blender space after import: glTF +Z front → Blender -Y front, up +Z
views = {'front3q': ((-9.5, -11.0, 4.6), 38), 'side': ((-15.5, -1.5, 2.0), 40), 'top': ((0.01, -1.6, 19), 42), 'rear3q': ((9.0, 10.5, 4.2), 38), 'close': ((-4.6, -5.6, 3.6), 40)}
for name, (pos, lens) in views.items():
    cam.location = pos; cam.data.lens = lens * 0.9
    target = mathutils.Vector((0, -1.0 if name != 'close' else -0.5, 1.2 if name != 'close' else 1.9))
    cam.rotation_euler = (target - mathutils.Vector(pos)).to_track_quat('-Z', 'Y').to_euler()
    sc.render.filepath = f'{out}/tank-{name}.png'
    bpy.ops.render.render(write_still=True)
