"""Editable Blender track from the exact game centerline/UV/collision geometry."""
import bpy,json
from pathlib import Path
ROOT=Path(__file__).resolve().parents[2]
bpy.ops.wm.read_factory_settings(use_empty=True);bpy.context.preferences.filepaths.save_version=0
scene=bpy.context.scene;scene.unit_settings.system='METRIC'
data=json.loads((ROOT/'data/circuit/layout.json').read_text())
geo=bpy.data.collections.new('COL_Circuit_Geometry');scene.collection.children.link(geo)
for surface in data['surfaces']:
    p=surface['positions'];vertices=[(p[i],-p[i+2],p[i+1])for i in range(0,len(p),3)];idx=surface['indices'];faces=[tuple(idx[i:i+3])for i in range(0,len(idx),3)]
    me=bpy.data.meshes.new(surface['name']);me.from_pydata(vertices,[],faces);me.update();o=bpy.data.objects.new(surface['name'],me);geo.objects.link(o)
    uv=me.uv_layers.new(name='World_Meters');src=surface['uv']
    for face in me.polygons:
        for loop in face.loop_indices:
            v=me.loops[loop].vertex_index;uv.data[loop].uv=(src[v*2],src[v*2+1])
    mat=bpy.data.materials.new('MAT_Asphalt'if'Asphalt'in o.name else'MAT_Gravel');mat.use_nodes=True;nodes=mat.node_tree.nodes;links=mat.node_tree.links;p=nodes.get('Principled BSDF');label='asphalt'if'Asphalt'in o.name else'gravel'
    for suffix,target,color in [('diff','Base Color','sRGB'),('rough','Roughness','Non-Color'),('nor_gl','Normal','Non-Color')]:
        node=nodes.new('ShaderNodeTexImage');node.image=bpy.data.images.load(str(ROOT/f'src/public/textures/circuit/{label}_{suffix}.jpg'),check_existing=True);node.image.colorspace_settings.name=color
        if suffix=='nor_gl':normal=nodes.new('ShaderNodeNormalMap');normal.inputs['Strength'].default_value=.4;links.new(node.outputs['Color'],normal.inputs['Color']);links.new(normal.outputs['Normal'],p.inputs[target])
        else:links.new(node.outputs['Color'],p.inputs[target])
    me.materials.append(mat)
scene['track_length_m']=data['length'];scene['track_width_m']=data['width'];scene['source']='Same centerline and triangulation as game, via data/circuit/layout.json'
scene.world=bpy.data.worlds.new('World_Circuit');scene.world.color=(.25,.32,.4)
for image in bpy.data.images:
    if image.source=='FILE':image.filepath='//../../src/public/textures/circuit/'+Path(image.filepath).name
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'tools/blender/baegun-track.blend'),compress=True)
print('Editable Blender track',data['length'])
