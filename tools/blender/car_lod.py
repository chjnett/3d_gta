# Far-distance LOD of a car: every visible mesh decimated (collapse) to a fraction of its triangles, exported
# next to the full model as <name>_lod.glb. The game draws it for parked and traffic cars further than ~45 m.
#   blender -b tools/blender/sedan.blend -P tools/blender/car_lod.py -- src/public/models/cars/sedan_lod.glb [ratio]
import bpy, sys

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
out = argv[0]
ratio = float(argv[1]) if len(argv) > 1 else 0.15
before = after = 0
for o in bpy.context.scene.objects:
    if o.type != 'MESH' or not o.visible_get():
        continue
    before += sum(len(p.vertices) - 2 for p in o.data.polygons)
    m = o.modifiers.new('lod', 'DECIMATE')
    m.decimate_type = 'COLLAPSE'
    m.ratio = ratio
    m.use_collapse_triangulate = True
bpy.ops.export_scene.gltf(filepath=out, export_format='GLB', use_visible=True, export_apply=True)
dg = bpy.context.evaluated_depsgraph_get()
for o in bpy.context.scene.objects:
    if o.type == 'MESH' and o.visible_get():
        after += sum(len(p.vertices) - 2 for p in o.evaluated_get(dg).data.polygons)
print(f'LOD {out}: {before} -> {after} triangles')
