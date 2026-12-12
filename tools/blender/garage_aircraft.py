"""Original personal aircraft collection. Metres, +Z forward in exported glTF."""
import bpy, bmesh, math, json
from pathlib import Path
from mathutils import Vector
ROOT=Path(__file__).resolve().parents[2]
OUT=ROOT/'src/public/models/garage';OUT.mkdir(parents=True,exist_ok=True)
bpy.context.preferences.filepaths.save_version=0
stats=[]
def G(p):return Vector((p[0],-p[2],p[1]))
def material(name,c,rough=.4,metal=0):
    m=bpy.data.materials.new(name);m.diffuse_color=(*c,1);m.use_nodes=True
    p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*c,1);p.inputs['Roughness'].default_value=rough;p.inputs['Metallic'].default_value=metal
    if name=='paint':p.inputs['Coat Weight'].default_value=1;p.inputs['Coat Roughness'].default_value=.12
    if 'Glass' in name:p.inputs['Alpha'].default_value=.45;m.surface_render_method='DITHERED'
    if 'Light' in name:p.inputs['Emission Color'].default_value=(*c,1);p.inputs['Emission Strength'].default_value=2
    return m
def finish(o,n,m,parent=None):
    o.name='SM_'+n;o.data.materials.append(m)
    if parent:o.parent=parent
    return o
def mesh(n,verts,faces,m,parent=None,smooth=True):
    me=bpy.data.meshes.new(n);me.from_pydata([G(v) for v in verts],[],faces);me.update();o=bpy.data.objects.new('SM_'+n,me);bpy.context.collection.objects.link(o);me.materials.append(m)
    if parent:o.parent=parent
    for p in me.polygons:p.use_smooth=smooth
    # planar metre-scaled UVs, including unwrapped loft strips for future liveries
    uv=me.uv_layers.new(name='UVMap')
    for p in me.polygons:
        for li in p.loop_indices:
            v=me.vertices[me.loops[li].vertex_index].co;uv.data[li].uv=(v.y*.2,v.x*.2+v.z*.1)
    return o
def box(n,p,s,m,bevel=.02,parent=None):
    bpy.ops.mesh.primitive_cube_add(size=1,location=G(p));o=finish(bpy.context.object,n,m,parent);o.scale=(s[0],s[2],s[1]);bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    if bevel:b=o.modifiers.new('Edge radii','BEVEL');b.width=bevel;b.segments=3;o.modifiers.new('Normals','WEIGHTED_NORMAL')
    return o
def tube(n,a,b,r,m,parent=None,vertices=24):
    a,b=G(a),G(b);d=b-a;bpy.ops.mesh.primitive_cylinder_add(vertices=vertices,radius=r,depth=d.length,location=(a+b)/2);o=finish(bpy.context.object,n,m,parent);o.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    for f in o.data.polygons:f.use_smooth=True
    return o
def empty(n,p=(0,0,0)):
    o=bpy.data.objects.new(n,None);bpy.context.collection.objects.link(o);o.location=G(p);return o
def loft(n,stations,m):
    v=[];N=64
    for z,y,w,h in stations:
        for i in range(N):a=2*math.pi*i/N;v.append((math.cos(a)*w,y+math.sin(a)*h,z))
    f=[]
    for k in range(len(stations)-1):
        for i in range(N):
            if n=='Fuselage' and .9<(stations[k][0]+stations[k+1][0])/2<3.4 and 0<=i<N//2:continue
            a=k*N+i;b=k*N+(i+1)%N;f.append((a,b,b+N,a+N))
    f.extend([tuple(reversed(range(N))),tuple((len(stations)-1)*N+i for i in range(N))]);return mesh(n,v,f,m)
def foil(n,sections,m):
    # Closed NACA-like section: curved leading edge, cambered crown, thin trailing edge.
    verts=[];N=36
    for x,y,z,chord,thick in sections:
        for i in range(N):
            a=2*math.pi*i/N;t=(1-math.cos(a))/2
            h=5*thick*(.2969*math.sqrt(max(.00001,t))-.126*t-.3516*t*t+.2843*t**3-.1036*t**4)
            verts.append((x,y+math.copysign(h,a-math.pi)+.022*math.sin(math.pi*t),z+(t-.5)*chord))
    faces=[]
    for k in range(len(sections)-1):
        for i in range(N):a=k*N+i;b=k*N+(i+1)%N;faces.append((a,b,b+N,a+N))
    faces.extend([tuple(reversed(range(N))),tuple((len(sections)-1)*N+i for i in range(N))]);return mesh(n,verts,faces,m)
def badge(text,p,size,m):
    c=bpy.data.curves.new('Registration','FONT');c.body=text;c.size=size;c.align_x='CENTER';c.extrude=.001;o=bpy.data.objects.new('SM_Registration',c);bpy.context.collection.objects.link(o);o.location=G(p);o.rotation_euler=(math.pi/2,0,math.pi);c.materials.append(m)
for ident in ['aero','sora']:
    bpy.ops.wm.read_factory_settings(use_empty=True);bpy.context.preferences.filepaths.save_version=0;bpy.context.scene.unit_settings.system='METRIC'
    col=bpy.data.collections.new('COL_'+ident.upper());bpy.context.scene.collection.children.link(col);bpy.context.view_layer.active_layer_collection=bpy.context.view_layer.layer_collection.children[col.name];jet=ident=='aero'
    paint=material('paint',(.75,.79,.80) if jet else (.075,.20,.29),.22,.35)
    white=material('MAT_Ivory',(.91,.91,.85),.28,.15);metal=material('MAT_Titanium',(.32,.36,.39),.27,.9);dark=material('MAT_Carbon',(.014,.021,.027),.35,.35)
    glass=material('MAT_Glass',(.025,.075,.10),.08,.28);rubber=material('MAT_Rubber',(.012,.014,.016),.9);leather=material('MAT_Leather',(.22,.105,.05),.65)
    red=material('MAT_LightRed',(.8,.012,.005));green=material('MAT_LightGreen',(.01,.65,.15));light=material('MAT_LightWhite',(.8,.88,1))
    # Profile stations produce a continuous taper instead of stacked cylinders.
    stations=[(-4.8,1.7,.045,.065),(-4.2,1.65,.22,.26),(-3.2,1.62,.45,.48),(-2,1.65,.72,.72),(-.5,1.65,.84,.88),(.9,1.65,.84,.84),(1.4,1.65,.82,.65),(2.4,1.6,.65,.66),(3.4,1.5,.38,.39),(4.2,1.4,.025,.035)]
    loft('Fuselage',stations,white if jet else paint)
    loft('Lower_livery',[(z,y-.28,w*1.003,h*.58)for z,y,w,h in stations],paint)
    # Individual curved side windows inset into a narrow dark frame.
    for side in [-1,1]:
        for z in [-1.65,-.55,.55]:
            verts=[]
            for zz,yy in [(z-.32,1.83),(z+.32,1.83),(z+.32,2.25),(z-.32,2.25)]:verts.append((side*(.807 if z>-.8 else .74),yy,zz))
            mesh('Cabin_window',verts,[(0,1,2,3)],glass,smooth=False)
        mesh('Cockpit_side_glazing',[(side*.78,1.88,1.15),(side*.66,2.28,1.5),(side*.36,1.95,2.52),(side*.55,1.67,2.25)],[(0,1,2,3)],glass)
        tube('Window_frame',(side*.67,2.3,1.5),(side*.36,1.96,2.54),.022,metal)
        # Door seam, inset latch, wing-root walkway and inspection panels.
        tube('Door_seam',(side*.83,1.25,-.03),(side*.83,2.25,-.03),.009,dark)
        box('Recessed_handle',(side*.843,1.55,.14),(.014,.04,.19),metal,.01)
        for z in [.9,-1.7]:box('Service_hatch',(side*.8,1.40,z),(.015,.18,.22),metal,.025)
    mesh('Windscreen',[(-.65,2.29,1.52),(.65,2.29,1.52),(.38,1.96,2.55),(-.38,1.96,2.55)],[(0,1,2,3)],glass)
    tube('Windscreen_mullion',(0,2.31,1.53),(0,1.97,2.57),.022,metal)
    box('Cockpit_roof',(0,2.31,1.19),(1.3,.035,.65),white,.025)
    wingY=1.05 if jet else 2.38;span=5.3 if jet else 5.9
    for side in [-1,1]:
        foil('Main_wing',[(side*.55,wingY,-.05,2.1,.15),(side*2,wingY+.04,-.55,1.7,.13),(side*span,wingY+.2,-1.45,.7,.07)],paint)
        foil('Elevator',[(side*.18,2.02,-3.72,1.3,.1),(side*2.1,2.18,-4.1,.65,.06)],white)
        # Split aileron and flap seams, plus pylons and position lamps.
        tube('Aileron_hinge',(side*2.4,wingY+.12,-1.35),(side*(span-.15),wingY+.23,-1.7),.011,dark)
        tube('Flap_hinge',(side*.95,wingY+.06,-.79),(side*2.3,wingY+.10,-1.14),.013,dark)
        box('Nav_light',(side*span,wingY+.23,-1.43),(.09,.055,.22),red if side>0 else green,.025)
        tube('Landing_light',(side*1.05,wingY,.69),(side*1.05,wingY,.77),.09,light)
        if not jet:tube('Wing_strut',(side*.53,.98,.18),(side*2.5,2.38,-.3),.037,metal)
        # Main landing gear: articulated oleo, fork, brake and six-spoke wheel.
        x=side*1.34;z=-.8
        tube('Oleo_leg',(side*.72,1.06,z),(x,.38,z-.1),.06,metal)
        wheel=empty('wheel_left' if side>0 else 'wheel_right',(x,.31,z-.1))
        tube('Tyre',(-.11,0,0),(.11,0,0),.31,rubber,wheel,48)
        tube('Hub',(-.115,0,0),(.115,0,0),.16,metal,wheel,36)
        for a in range(6):
            an=a*math.tau/6;tube('Brake_spoke',(side*.12,0,0),(side*.12,math.cos(an)*.21,math.sin(an)*.21),.018,white,wheel)
        box('Gear_fairing',(x,.49,z-.1),(.34,.24,.55),paint,.09)
    # Vertical tail with swept outline and separate rudder line.
    mesh('Fin',[(-.07,1.8,-3.2),(-.045,4,-4.15),(-.035,4.05,-4.9),(-.05,1.75,-4.6),(.07,1.8,-3.2),(.045,4,-4.15),(.035,4.05,-4.9),(.05,1.75,-4.6)],[(0,1,2,3),(4,7,6,5),(0,4,5,1),(1,5,6,2),(2,6,7,3),(3,7,4,0)],paint)
    tube('Rudder_line',(0,3.91,-4.65),(0,2.05,-4.35),.012,metal)
    nose=empty('wheel_nose',(0,.25,2.55));tube('Nose_tyre',(-.085,0,0),(.085,0,0),.25,rubber,nose,48);tube('Nose_hub',(-.09,0,0),(.09,0,0),.13,metal,nose)
    tube('Nose_oleo',(0,.3,2.55),(0,1.16,2.4),.055,metal)
    if jet:
        loft('Dorsal_engine',[(-3.65,2.6,.32,.34),(-3.3,2.65,.40,.40),(-2.2,2.67,.42,.42),(-1.45,2.55,.34,.34)],paint)
        tube('Intake', (0,2.55,-1.44),(0,2.55,-1.39),.29,dark,vertices=64)
        tube('Exhaust',(0,2.6,-3.67),(0,2.6,-3.5),.28,metal,vertices=64)
        tube('Exhaust_core',(0,2.6,-3.69),(0,2.6,-3.67),.22,dark,vertices=48)
    else:
        prop=empty('propeller',(0,1.45,4.32))
        for i in range(5):
            a=i*math.tau/5;verts=[]
            for r,w in [(.2,.06),(.75,.14),(1.18,.09)]:
                for d in [-w,w]:verts.append((math.cos(a)*r-math.sin(a)*d,math.sin(a)*r+math.cos(a)*d,r*.06))
            o=mesh('Composite_propeller',verts,[(0,1,3,2),(2,3,5,4)],dark,prop);mod=o.modifiers.new('Blade thickness','SOLIDIFY');mod.thickness=.018
        tube('Spinner',(0,1.45,4.2),(0,1.45,4.52),.20,metal)
        for side in [-1,1]:tube('Turbine_exhaust',(side*.33,1.23,3.05),(side*.51,1.15,2.75),.12,metal)
    # Cockpit and leather cabin furnishing, visible through transparent glazing.
    box('Dashboard',(0,1.52,1.6),(1.25,.16,.45),dark,.06)
    for x in [-.32,.32]:
        box('Glass_display',(x,1.65,1.45),(.4,.22,.025),glass,.02)
        tube('Control_column',(x,1.1,1.05),(x,1.46,1.2),.025,metal)
        tube('Yoke',(x-.12,1.46,1.2),(x+.12,1.46,1.2),.025,dark)
        for z in [.55,-.7,-1.8]:
            box('Seat_cushion',(x,1.15,z),(.46,.13,.45),leather,.06)
            box('Seat_back',(x,1.48,z-.2),(.46,.60,.12),leather,.065)
    badge('AERO S1' if jet else 'SORA T6',(0,2.6,-.9),.18,dark)
    for z in [-2.5,1.1]:tube('Antenna',(0,2.47,z),(0,2.78,z-.08),.018,white)
    # Recalculate closed shells after mirrored wings so their outward normals agree.
    for o in bpy.context.scene.objects:
        if o.type=='MESH' and len(o.data.polygons)>6:
            bm=bmesh.new();bm.from_mesh(o.data);bmesh.ops.recalc_face_normals(bm,faces=bm.faces);bm.to_mesh(o.data);bm.free()
    bpy.context.scene['asset_pivot_description']='Metres, ground origin; +Z forward after Y-up export'
    deps=bpy.context.evaluated_depsgraph_get();tri=sum(sum(len(f.vertices)-2 for f in o.evaluated_get(deps).data.polygons)for o in bpy.context.scene.objects if o.type=='MESH')
    bpy.ops.wm.save_as_mainfile(filepath=str(ROOT/f'tools/blender/{ident}.blend'),compress=True)
    path=OUT/f'{ident}.glb';bpy.ops.export_scene.gltf(filepath=str(path),export_format='GLB',export_apply=True)
    stats.append({'id':ident,'triangles':tri,'bytes':path.stat().st_size,'originalDesign':True,'forward':'+Z','groundY':0})
(ROOT/'docs/qa/garage-aircraft-validation.json').write_text(json.dumps(stats,indent=2));print(stats)
