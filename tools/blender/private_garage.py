"""Original meter-scale automotive gallery + hangar. Run with Blender 5.3 -b --python.
Game coordinates: X right, Y up, Z front; G maps to Blender Z up.
Only writes its .blend, estate.glb and garage-estate-validation.json companions.
"""
import bpy, math, json, struct
from pathlib import Path
from mathutils import Vector
ROOT = Path(__file__).resolve().parents[2]
BLEND = ROOT/'tools/blender/private-garage.blend'
GLB = ROOT/'src/public/models/garage/estate.glb'
REPORT = ROOT/'docs/qa/garage-estate-validation.json'
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
for c in list(bpy.data.collections):
    if c.name != 'Collection': bpy.data.collections.remove(c)
bpy.context.preferences.filepaths.save_version = 0
bpy.context.scene.unit_settings.system='METRIC'
bpy.context.scene.unit_settings.scale_length=1

def G(x,y,z): return (x,-z,y)
def collection(name):
    c=bpy.data.collections.new('COL_'+name); bpy.context.scene.collection.children.link(c); return c
C={n:collection(n) for n in ['Architecture','Roof','Glazing','Interiors','Display','Lighting','Doors','Collision']}
def mat(name,color,metal=0,rough=.5,alpha=1):
    m=bpy.data.materials.new('MAT_'+name); m.diffuse_color=(*color,alpha); m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF'); p.inputs['Base Color'].default_value=(*color,alpha)
    p.inputs['Metallic'].default_value=metal; p.inputs['Roughness'].default_value=rough
    p.inputs['Alpha'].default_value=alpha
    if alpha<1:
        p.inputs['Transmission Weight'].default_value=.35
        m.surface_render_method='DITHERED'
    return m
M={
 'Concrete':mat('Concrete',(.38,.40,.39),0,.73),
 'Steel':mat('Steel',(.045,.062,.075),.78,.28),
 'Glass':mat('Glass',(.58,.78,.82),.08,.12,.18),
 'Wood':mat('Wood',(.24,.105,.043),0,.4),
 'Emissive':mat('Emissive',(1,.84,.59),0,.25),
 'Ivory':mat('Ivory',(.76,.73,.66),0,.32),
 'Leather':mat('Leather',(.12,.065,.038),0,.56),
 'Brass':mat('Brass',(.47,.32,.13),.8,.28),
 'Inlay':mat('Inlay',(.095,.12,.13),.35,.28)}
p=M['Emissive'].node_tree.nodes.get('Principled BSDF')
p.inputs['Emission Color'].default_value=(1,.84,.59,1); p.inputs['Emission Strength'].default_value=3

def move(o,c):
    for old in list(o.users_collection): old.objects.unlink(o)
    C[c].objects.link(o)
def empty(name,pos,c='Doors'):
    o=bpy.data.objects.new(name,None); C[c].objects.link(o); o.location=G(*pos); return o

def box(name,pos,size,material='Steel',c='Architecture',parent=None,bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1,location=G(*pos)); o=bpy.context.object; o.name=name if name.startswith('COLBOX_') else 'SM_'+name
    o.dimensions=(size[0],size[2],size[1]); bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    o.data.materials.append(M[material]); move(o,c)
    # World-meter projected UVs, independent of primitive scaling.
    uv=o.data.uv_layers.active
    for poly in o.data.polygons:
        normal=poly.normal; axis=max(range(3),key=lambda i:abs(normal[i])); axes=[i for i in range(3) if i!=axis]
        for li in poly.loop_indices:
            v=o.data.vertices[o.data.loops[li].vertex_index].co
            uv.data[li].uv=(v[axes[0]],v[axes[1]])
    if bevel:
        mod=o.modifiers.new('Soft manufactured edges','BEVEL'); mod.width=bevel; mod.segments=2
        bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier=mod.name)
    if parent: o.parent=parent # supplied coordinates are intentionally local
    return o

def solid(name,pos,size,material='Concrete',c='Architecture'):
    o=box(name,pos,size,material,c)
    q=box('COLBOX_'+name,pos,size,'Steel','Collision'); q['runtime_hidden']=True; q['collider']='fixed_box'
    return o

def beam(name,a,b,width=.12,material='Steel',c='Roof'):
    av=Vector(G(*a)); bv=Vector(G(*b)); d=bv-av
    o=box(name,(0,0,0),(width,d.length,width),material,c)
    o.location=(av+bv)/2; o.rotation_euler=d.to_track_quat('Z','Y').to_euler(); return o

# Continuous floors lie below the walking datum; no floor collision boxes.
box('Showroom_slab',(0,-.15,0),(48,.3,28),'Concrete')
box('Hangar_slab',(46,-.15,0),(38,.3,36),'Concrete')
box('Connecting_passage_slab',(25.5,-.15,-10),(3,.3,5),'Concrete')
# Showroom side walls leave a 4m pedestrian opening on east, near rear.
solid('Gallery_west_plinth',(-23.8,1.1,0),(.4,2.2,28))
solid('Gallery_east_rear',(23.8,1.1,-13),(.4,2.2,2))
solid('Gallery_east_forward',(23.8,1.1,3),(.4,2.2,22))
solid('Gallery_rear',(0,2.8,-13.8),(48,5.6,.4))
# Rear clerestory, with rhythmic dark vertical fins.
box('Rear_clerestory',(0,6.4,-13.8),(47.4,1.4,.12),'Glass','Glazing')
for x in range(-24,25,6):
    solid('Gallery_column_'+str(x),(x,3.75,-13.65),(.3,7.5,.4),'Steel')
    box('Rear_mullion_'+str(x),(x,6.45,-13.7),(.09,1.65,.18),'Steel','Glazing')
# Front portal widths exactly 9m: [-18.5,-9.5],[-4.5,4.5],[9.5,18.5].
for a,b in [(-24,-18.5),(-9.5,-4.5),(4.5,9.5),(18.5,24)]:
    x=(a+b)/2
    solid('Front_sill_'+str(x),(x,.35,13.8),(b-a,.7,.4))
    box('Front_fixed_glass_'+str(x),(x,2.9,13.8),(b-a-.25,4.4,.13),'Glass','Glazing')
    solid('Front_pier_'+str(x),(x,3.75,13.8),(.28,7.5,.4),'Steel')
solid('Gallery_front_header',(0,6.4,13.8),(48,2.2,.45),'Concrete')
# Side clerestory and mullions don't span the rear connection.
for side in [-1,1]:
    for z in [-11,-5,1,7,13]:
        if side==1 and z==-11: continue
        box('Side_glass_%s_%s'%(side,z),(side*23.8,4.65,z),(.12,4.7,5.6),'Glass','Glazing')
        solid('Side_column_%s_%s'%(side,z),(side*23.8,3.75,z-2.8),(.32,7.5,.32),'Steel')
# Door root game Y=5.15 is the OPEN pose. Setting root Y=0 closes panel 0..5.
doors=[]
for i,x in enumerate([-14,0,14],1):
    root=empty('door_'+str(i),(x,5.15,14))
    root['closed_game_y']=0.0; root['open_game_y']=5.15
    root['asset_pivot_description']='Bottom centre; children local Y 0..5; translate root vertically in game Y.'
    for y in [.5,1.5,2.5,3.5,4.5]:
        box('Door_%s_section_%s'%(i,y),(0,y,0),(8.9,1.0,.12),'Steel','Doors',root)
        box('Door_%s_glazing_%s'%(i,y),(0,y,.075),(8.55,.65,.045),'Glass','Doors',root)
    doors.append(root)
sign=empty('garage_sign',(0,5.8,14.15))
sign['asset_pivot_description']='Panel centre; face normal game +Z; 10m by 1m.'
box('Garage_nameplate',(0,0,0),(10,1,.12),'Ivory','Doors',sign)
# Gallery roof solid strips and framed skylights, actual roof present.
for a,b in [(-24,-12),(-10,10),(12,24)]:
    box('Gallery_roof_'+str(a),((a+b)/2,7.42,0),(b-a,.16,28),'Ivory','Roof')
for x in [-11,11]:
    box('Gallery_skylight_'+str(x),(x,7.45,0),(2,.09,27.6),'Glass','Glazing')
    for xx in [x-1,x+1]: box('Skylight_curb_'+str(xx),(xx,7.5,0),(.1,.2,28),'Steel','Roof')
# Full-span Warren trusses, transverse X, repeated in depth.
for z in [-12,-6,0,6,12]:
    for h in [6.65,7.2]: beam('Gallery_truss_chord',(-23.7,h,z),(23.7,h,z),.12)
    for j in range(16):
        a=-23.7+j*2.9625; b=a+2.9625
        beam('Gallery_truss_web',(a,6.65 if j%2==0 else 7.2,z),(b,7.2 if j%2==0 else 6.65,z),.075)
for x in [-18,-6,6,18]:
    box('Gallery_LED_'+str(x),(x,6.5,0),(.09,.055,23),'Emissive','Lighting')
# Hangar: large clear front, rear and split west wall to connect gallery.
solid('Hangar_rear',(46,4.3,-17.8),(38,8.6,.4))
solid('Hangar_east',(64.8,4.3,0),(.4,8.6,36))
solid('Hangar_west_rear',(27.2,4.3,-15),(.4,8.6,6))
solid('Hangar_west_forward',(27.2,4.3,5),(.4,8.6,26))
for x in [28,64]: solid('Hangar_front_pier_'+str(x),(x,5.5,17.8),(2,11,.5),'Steel')
solid('Hangar_front_lintel',(46,10.05,17.8),(34,1.9,.5),'Steel')
for x in [27.25,64.75]:
    box('Hangar_clerestory_'+str(x),(x,9.6,0),(.1,1.7,35.5),'Glass','Glazing')
for z in [-17,-10,-3,4,11,17]:
    for x in [27.3,64.7]:
        # No proxy at passage centre z=-10 on west.
        if not (x<30 and z==-10): solid('Hangar_column_%s_%s'%(x,z),(x,5.5,z),(.35,11,.35),'Steel')
    for h in [9.4,10.6]: beam('Hangar_truss_chord',(27.4,h,z),(64.6,h,z),.18)
    for j in range(12):
        a=27.4+j*3.1
        beam('Hangar_truss_web',(a,9.4 if j%2==0 else 10.6,z),(a+3.1,10.6 if j%2==0 else 9.4,z),.10)
for a,b in [(27,36),(38,54),(56,65)]: box('Hangar_roof_'+str(a),((a+b)/2,10.9,0),(b-a,.2,36),'Steel','Roof')
for x in [37,55]:
    box('Hangar_skylight_'+str(x),(x,10.95,0),(2,.08,35.6),'Glass','Glazing')
    for xx in [x-1,x+1]: box('Hangar_skylight_frame',(xx,11,0),(.1,.15,36),'Steel','Roof')
for x in [32,42,50,60]: box('Hangar_LED',(x,9.15,0),(.12,.06,30),'Emissive','Lighting')
hd=empty('hangar_door',(46,9.15,18))
hd['closed_game_y']=0.; hd['open_game_y']=9.15
hd['asset_pivot_description']='Bottom centre; local panel Y 0..9; slides upward in game Y.'
for y in [.75,2.25,3.75,5.25,6.75,8.25]:
    box('Hangar_door_section',(0,y,0),(33.8,1.5,.16),'Steel','Doors',hd)
    box('Hangar_door_rib',(0,y,.1),(33.7,.06,.06),'Ivory','Doors',hd)
# Passage cover spans 3m gap without obstructions.
box('Passage_canopy',(25.5,3.6,-10),(3.4,.15,4.5),'Steel','Roof')
box('Passage_LED',(25.5,3.45,-10),(2.6,.06,.08),'Emissive','Lighting')
# Elevated rear auto lounge; vehicle lanes remain well forward of mezzanine.
box('Mezzanine_deck',(-5,3.15,-10.4),(31,.3,6.3),'Wood','Interiors')
for x in [-20,0,10]: solid('Mezzanine_support_'+str(x),(x,1.5,-12.5),(.22,3,.22),'Steel')
solid('Lounge_front_rail',(-5,3.88,-7.3),(31,1.16,.07),'Glass','Glazing')
box('Lounge_handrail',(-5,4.5,-7.3),(31,.07,.08),'Brass','Interiors')
for x in [-20,-15,-10,-5,0,5,10]: box('Rail_post',(x,3.9,-7.3),(.055,1.2,.055),'Steel','Interiors')
# Stair at rear right, rising toward rear; low open risers, glass side rail.
for j in range(18):
    z=-5.5-j*.38; y=(j+1)*3.3/18
    box('Stair_tread_%02d'%j,(13.3,y-.055,z),(2.1,.11,.4),'Wood','Interiors')
for x in [12.25,14.35]:
    beam('Stair_stringer',(x,.05,-5.2),(x,3.2,-12.1),.14,c='Interiors')
    beam('Stair_handrail',(x,1.15,-5.2),(x,4.35,-12.1),.065,'Brass','Interiors')
    for j in range(0,18,3):
        y=(j+1)*3.3/18; z=-5.5-j*.38
        box('Stair_baluster',(x,y+.5,z),(.045,1,.045),'Steel','Interiors')
box('Stair_landing',(11.65,3.15,-12.1),(3.4,.3,2.2),'Wood','Interiors')
# Lounge furniture: paired tailored sofas, floating desk and low tables.
def sofa(name,x,z,width=3.5,base=3.3):
    box(name+'_base',(x,base+.25,z),(width,.4,1.05),'Leather','Interiors',bevel=.08)
    box(name+'_back',(x,base+.7,z-.42),(width,.75,.22),'Leather','Interiors',bevel=.06)
    for sx in [x-width/2+.13,x+width/2-.13]: box(name+'_arm',(sx,base+.5,z),(.24,.55,1.05),'Leather','Interiors',bevel=.05)
    for xx in [x-width*.35,x+width*.35]: box(name+'_foot',(xx,base+.08,z),(.1,.16,.7),'Brass','Interiors')
sofa('Lounge_sofa_A',-15,-10.6,5); sofa('Lounge_sofa_B',-7,-10.6,5)
for x in [-15,-7]: box('Lounge_coffee_table',(x,3.7,-8.8),(2.4,.12,.8),'Wood','Interiors',bevel=.035)
box('Lounge_desk',(4,4.05,-11.2),(5,.15,1.3),'Wood','Interiors',bevel=.03)
for x in [2,6]: box('Desk_leg',(x,3.65,-11.2),(.1,.7,1),'Brass','Interiors')
box('Desk_display',(4,4.53,-11.55),(1.15,.65,.07),'Steel','Interiors')
sofa('Desk_chair',4,-9.8,1.1)
# Wood slat back feature, restrained broad panels.
for x in range(-20,11,2): box('Lounge_wall_slat',(x,4.8,-13.5),(.5,2.8,.12),'Wood','Interiors')
# Ground rear service benches and tool drawers under lounge.
for x in [-17,-8,2]:
    box('Service_cabinet',(x,.6,-12.5),(5,1.2,.85),'Steel','Interiors')
    box('Service_benchtop',(x,1.25,-12.45),(5.2,.12,1),'Wood','Interiors')
    for y in [.25,.55,.85]:
        box('Drawer_face',(x,y,-11.99),(4.8,.24,.04),'Inlay','Interiors')
        box('Drawer_pull',(x,y+.05,-11.94),(.7,.035,.04),'Brass','Interiors')
# Two-post lift at far west rear, outside display and drive-out lanes.
for x in [-22,-18]:
    box('Lift_post',(x,1.9,-8),( .3,3.8,.4),'Steel','Interiors')
    box('Lift_foot',(x,.08,-8),(.8,.16,.9),'Steel','Interiors')
    for z in [-6.7,-9.3]: box('Lift_arm',(x+(.8 if x<-20 else -.8),.2,z),(1.9,.14,.18),'Brass','Interiors')
# Four flush pads leave floor clear; each bounded by an elegant thin luminous edge.
for i,x in enumerate([-17,-6,6,17]):
    w=5.2 if i<2 else 3.2; d=6.2 if i<2 else 4.2
    box('Display_pad_'+str(i+1),(x,.015,0),(w,.03,d),'Inlay','Display')
    for z in [-d/2,d/2]: box('Display_edge',(x,.034,z),(w,.012,.035),'Brass','Display')
    for xx in [x-w/2,x+w/2]: box('Display_edge',(xx,.034,0),(.035,.012,d),'Brass','Display')
    box('Display_plaque',(x,.045,-d/2-.3),(.65,.06,.25),'Ivory','Display')
# Hangar floor bay marks (no aircraft: populated at runtime).
for x in [38,54]:
    for xx in [x-6,x+6]: box('Aircraft_bay_edge',(xx,.012,-1),(.07,.024,26),'Ivory','Display')
    for z in [-14,12]: box('Aircraft_bay_end',(x,.013,z),(12,.026,.07),'Ivory','Display')
    for z in range(-12,13,3): box('Aircraft_bay_centerline',(x,.015,z),(.08,.03,1.5),'Brass','Display')
for x in [34,44,56]:
    box('Hangar_tool_cabinet',(x,.8,-16.8),(3,1.6,.9),'Steel','Interiors')
    box('Hangar_worktop',(x,1.64,-16.8),(3.1,.08,1),'Wood','Interiors')
    for y in [.35,.8,1.25]: box('Hangar_cabinet_pull',(x,y,-16.32),(1.4,.04,.05),'Brass','Interiors')
# Metadata deliberately avoids reserved glTF/Three.js property `pivot`.
scene=bpy.context.scene
scene['asset_pivot_description']='Estate origin at showroom floor centre. glTF +Y up, +Z front. Meters.'
scene['door_initial_state']='OPEN; showroom roots Y=5.15, hangar root Y=9.15; set root Y=0 to close.'
scene['collision_policy']='Hide exported COLBOX_ meshes at runtime and derive fixed boxes; no floor or opening proxies.'
# Save useful solid material viewport from front, no render/texture files.
for area in bpy.context.screen.areas:
    if area.type=='VIEW_3D':
        area.spaces.active.region_3d.view_distance=90
        area.spaces.active.region_3d.view_location=G(20,3,0)
GLB.parent.mkdir(parents=True,exist_ok=True); REPORT.parent.mkdir(parents=True,exist_ok=True)
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND),compress=True)
bpy.ops.export_scene.gltf(filepath=str(GLB),export_format='GLB',export_yup=True,export_extras=True,export_apply=True,export_cameras=False,export_lights=False,export_materials='EXPORT')
# Validate actual exported GLB node data and accessor triangle counts.
raw=GLB.read_bytes(); json_len=struct.unpack_from('<I',raw,12)[0]; gltf=json.loads(raw[20:20+json_len])
nodes=gltf.get('nodes',[]); names=[n.get('name','') for n in nodes]
triangles=sum(gltf['accessors'][p['indices']]['count']//3 for m in gltf['meshes'] for p in m['primitives'])
world_points=[]
for o in scene.objects:
    if o.type=='MESH': world_points.extend([o.matrix_world@Vector(v) for v in o.bound_box])
bounds={'min':[min(v[i] for v in world_points) for i in [0,2,1]],'max':[max(v[i] for v in world_points) for i in [0,2,1]]}
# Blender y=-game z: invert and swap min/max for Z.
bounds['min'][2]=-max(v.y for v in world_points); bounds['max'][2]=-min(v.y for v in world_points)
def game_aabb(o):
    pts=[o.matrix_world@Vector(v) for v in o.bound_box]
    return ([min(v.x for v in pts),min(v.z for v in pts),-max(v.y for v in pts)],
            [max(v.x for v in pts),max(v.z for v in pts),-min(v.y for v in pts)])
def intersects(a,b):
    return all(a[0][i] < b[1][i]-1e-5 and a[1][i] > b[0][i]+1e-5 for i in range(3))
# Sweep person/vehicle clearance against actual structure, not just proxies.
# Raised door panels are intentionally included; floors below zero are excluded.
meshes=[o for o in scene.objects if o.type=='MESH' and not o.name.startswith('COLBOX_')]
clearance_volumes={
    **{'drive_'+str(i+1):([x-4.4,.05,13.45],[x+4.4,4.95,14.5]) for i,x in enumerate([-14,0,14])},
    'hangar_front':([29.1,.05,17.4],[62.9,9.,18.5]),
    'pedestrian_passage':([23.5,.05,-11.7],[27.5,2.5,-8.3]),
}
clearance_hits={name:[o.name for o in meshes if intersects(game_aabb(o),bounds)] for name,bounds in clearance_volumes.items()}
# Each door's local geometry is tested independently of its raised transform.
door_local_bounds={}
for root in doors+[hd]:
    pts=[ch.matrix_local@Vector(v) for ch in root.children for v in ch.bound_box]
    door_local_bounds[root.name]={'min_game_y':min(v.z for v in pts),'max_game_y':max(v.z for v in pts)}
checks={
 'geometry_clearances':all(not hits for hits in clearance_hits.values()),
 'door_panel_closed_bounds':all(abs(v['min_game_y'])<.001 and abs(v['max_game_y']-(9.0 if k=='hangar_door' else 5.0))<.001 for k,v in door_local_bounds.items()),
 'finite_transforms':all(math.isfinite(v) for o in scene.objects for row in o.matrix_world for v in row),
 'triangle_budget':triangles<100000,
 'combined_size_under_10MB':GLB.stat().st_size+BLEND.stat().st_size<10000000,
 'required_roots':all(x in names for x in ['door_1','door_2','door_3','hangar_door','garage_sign']),
 'collision_meshes_exported':len([n for n in names if n.startswith('COLBOX_')])>0,
 'no_reserved_pivot_property':all('pivot' not in n.get('extras',{}) for n in nodes),
 'all_meshes_have_uvs':all('TEXCOORD_0' in p['attributes'] for m in gltf['meshes'] for p in m['primitives']),
 'door_local_coordinates':all(abs(n['translation'][1]-5.15)<.001 for n in nodes if n.get('name') in ['door_1','door_2','door_3']),
}
report={'generator':'tools/blender/private_garage.py','blender_version':bpy.app.version_string,'coordinate_system':'+Y up / +Z front, meters','bounds_game':bounds,'triangles':triangles,'mesh_count':len(gltf['meshes']),'node_count':len(nodes),'collision_count':len([n for n in names if n.startswith('COLBOX_')]),'sizes_bytes':{'glb':GLB.stat().st_size,'compressed_blend':BLEND.stat().st_size},'checks':checks,'clearance_obstructions':clearance_hits,'door_panel_local_bounds':door_local_bounds,'door_roots':[{k:n[k] for k in ['name','translation','extras'] if k in n} for n in nodes if n.get('name') in ['door_1','door_2','door_3','hangar_door','garage_sign']],'drive_openings':[{'x':x,'width':9,'z':14,'clear_height':5} for x in [-14,0,14]],'hangar_opening':{'x':[29,63],'z':18,'clear_height':9.1},'pedestrian_connection':{'x':[23.6,27.4],'z':[-12,-8]},'display_centres':[[-17,0,0],[-6,0,0],[6,0,0],[17,0,0]],'aircraft_bays':[[38,0,-1],[54,0,-1]],'materials':[m['name'] for m in gltf['materials']],'notes':['Roof and raised doors are physically present; open door sections extend above roofs.','All COLBOX_ geometry is intentionally exported visible for runtime hiding.','No floor collider; parent supplies ground and vehicles/aircraft.','Concrete UV coordinates are projected in meters.']}
REPORT.write_text(json.dumps(report,indent=2)+'\n')
print('ESTATE_VALIDATION '+json.dumps(report))
assert all(checks.values()), checks
