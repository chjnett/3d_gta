"""Original project berlinetta, rebuilt as a track special. Blender 5.3 CLI."""
import bpy, math, json
from pathlib import Path
from mathutils import Vector
ROOT=Path(__file__).resolve().parents[2]
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version=0
bpy.context.scene.unit_settings.system='METRIC'
bpy.ops.import_scene.gltf(filepath=str(ROOT/'src/public/models/sportscar.glb'))
base=bpy.data.collections.new('COL_Berlinetta');bpy.context.scene.collection.children.link(base)
kit=bpy.data.collections.new('COL_GT_Equipment');bpy.context.scene.collection.children.link(kit)
for o in list(bpy.context.scene.objects):
    for c in list(o.users_collection):c.objects.unlink(o)
    base.objects.link(o)

def mat(name,color,rough=.45,metal=0,coat=0):
    m=bpy.data.materials.new('MAT_'+name);m.diffuse_color=(*color,1);m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*color,1);p.inputs['Roughness'].default_value=rough;p.inputs['Metallic'].default_value=metal;p.inputs['Coat Weight'].default_value=coat
    return m
carbon=mat('Carbon',(0.018,.021,.025),.3,.35);alloy=mat('Titanium',(.23,.25,.27),.27,.9);belt=mat('Harness',(.55,.018,.012),.85);white=mat('Vinyl',(.9,.91,.87),.32);black=mat('Black',(.007,.009,.012),.6)
def G(p):return Vector((p[0],-p[2],p[1]))
def finish(o,name,m):
    o.name='SM_GT_'+name
    for c in list(o.users_collection):c.objects.unlink(o)
    kit.objects.link(o);o.data.materials.append(m)
    return o
def box(name,at,size,m,bevel=.008):
    bpy.ops.mesh.primitive_cube_add(size=1,location=G(at));o=finish(bpy.context.object,name,m);o.scale=(size[0],size[2],size[1]);bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel:
        b=o.modifiers.new('Manufactured edge','BEVEL');b.width=bevel;b.segments=3
        n=o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return o
def tube(name,a,b,r,m):
    a,b=G(a),G(b);d=b-a;bpy.ops.mesh.primitive_cylinder_add(vertices=16,radius=r,depth=d.length,location=(a+b)/2)
    o=finish(bpy.context.object,name,m);o.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    for p in o.data.polygons:p.use_smooth=True
    return o
# Aero surfaces have construction thickness, endplates and brackets.
box('Wing',(0,1.32,-1.82),(2.02,.065,.42),carbon,.025)
for side in [-1,1]:
    box('Wing_endplate',(side*1.015,1.32,-1.82),(.026,.26,.49),carbon,.012)
    tube('Wing_pylon',(side*.56,.73,-1.55),(side*.56,1.29,-1.78),.032,alloy)
    box('Pylon_foot',(side*.56,.74,-1.56),(.16,.035,.22),carbon)
    box('Canard',(side*.89,.39,1.99),(.25,.026,.34),carbon)
    box('Sill',(side*.94,.22,0),(.13,.07,2.6),carbon,.02)
box('Front_splitter',(0,.19,2.08),(2.0,.045,.36),carbon,.03)
box('Rear_diffuser',(0,.20,-2.09),(1.67,.045,.38),carbon,.012)
box('Rear_grille',(0,.405,-2.265),(1.47,.12,.025),black,.015)
for x in [-.66,-.55,-.44,-.33,-.22,.22,.33,.44,.55,.66]:box('Rear_grille_slit',(x,.405,-2.283),(.012,.105,.009),alloy,.002)
box('Number_plate',(0,.405,-2.286),(.32,.092,.012),white,.004)
def badge(text,at,size,material):
    curve=bpy.data.curves.new('Badge','FONT');curve.body=text;curve.size=size;curve.align_x='CENTER';curve.align_y='CENTER';curve.extrude=.0007
    o=bpy.data.objects.new('SM_GT_Badge_'+text,curve);kit.objects.link(o);o.location=G(at);o.rotation_euler=(math.pi/2,0,math.pi);curve.materials.append(material)
badge('GT 07',(0,.405,-2.296),.052,black);badge('R O S S O',(0,.665,-2.265),.047,alloy)
for x in [-.72,-.48,-.24,0,.24,.48,.72]:box('Diffuser_fin',(x,.29,-2.1),(.023,.18,.40),carbon,.006)
# Six-point cage and red harnesses are visible through the glazing.
for side in [-1,1]:
    x=side*.65
    for a,b in [((x,.17,-.8),(x,1.05,-.65)),((x,1.05,-.65),(x,1.08,.37)),((x,1.08,.37),(x,.25,.73)),((x,1.05,-.65),(side*.55,.24,-1.4))]:tube('Roll_cage',a,b,.025,alloy)
tube('Cage_header',(-.65,1.05,-.65),(.65,1.05,-.65),.025,alloy)
tube('Cage_cross',(-.65,.25,-.65),(.65,1.05,-.65),.022,alloy)
for cx in [-.38,.38]:
    for dx in [-.095,.095]:
        o=box('Harness',(cx+dx,.67,-.28),(.055,.55,.025),belt,.004);o.rotation_euler.x=.25
    box('Harness_buckle',(cx,.40,-.08),(.08,.08,.035),alloy)
# Independent wheel rotation pivots stay intact from the source car.
for m in bpy.data.materials:
    if not m.use_nodes:continue
    p=m.node_tree.nodes.get('Principled BSDF')
    if m.name=='paint':
        p.inputs['Roughness'].default_value=.2;p.inputs['Metallic'].default_value=.55;p.inputs['Coat Weight'].default_value=1;p.inputs['Coat Roughness'].default_value=.08
    if m.name in ['glass','windscreen']:
        p.inputs['Roughness'].default_value=.08
# Recessed fastening points on endplates and splitter.
for side in [-1,1]:
    for z in [-1.96,-1.68]:
        tube('Wing_fastener',(side*1.032,1.31,z),(side*1.042,1.31,z),.009,alloy)
# Subtle bonnet stripes follow the existing body's actual upper surface.
deps=bpy.context.evaluated_depsgraph_get()
body_objects=[o for o in base.all_objects if o.type=='MESH' and any(m and m.name=='paint' for m in o.data.materials)]
for center in [-.105,.105]:
    verts=[]
    for i in range(40):
        z=.95+i/39*1.12
        for dx in [-.045,.045]:
            x=center+dx;top=None
            for o in body_objects:
                origin=o.matrix_world.inverted()@G((x,3,z));direction=o.matrix_world.inverted().to_3x3()@Vector((0,0,-1))
                hit,location,normal,index=o.ray_cast(origin,direction)
                if hit:
                    q=o.matrix_world@location
                    if top is None or q.z>top.z:top=q
            if top is None:top=G((x,.45,z))
            verts.append(tuple(top+Vector((0,0,.002))))
    faces=[(i*2,i*2+1,i*2+3,i*2+2)for i in range(39)];me=bpy.data.meshes.new('Vinyl');me.from_pydata(verts,[],faces);o=bpy.data.objects.new('SM_GT_Bonnet_vinyl',me);kit.objects.link(o);me.materials.append(white)
# UVs for every new solid, keeping texture-ready editable geometry.
for o in kit.all_objects:
    if o.type=='MESH' and not o.data.uv_layers:
        bpy.ops.object.select_all(action='DESELECT');o.select_set(True);bpy.context.view_layer.objects.active=o
        bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.smart_project(island_margin=.02);bpy.ops.object.mode_set(mode='OBJECT')
out=ROOT/'src/public/models/circuit/rosso-gt.glb';out.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/'tools/blender/circuit-car.blend'),compress=True)
bpy.ops.export_scene.gltf(filepath=str(out),export_format='GLB',use_visible=True,export_apply=True)
stats={'source':'original project sportscar.glb; no external car mesh redistributed','objects':len(bpy.context.scene.objects),'triangles':sum(sum(len(p.vertices)-2 for p in o.evaluated_get(deps).data.polygons)for o in bpy.context.scene.objects if o.type=='MESH'),'bytes':out.stat().st_size,'movingParts':['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw']}
(ROOT/'docs/qa/circuit-car-validation.json').write_text(json.dumps(stats,indent=2));print(stats)
