"""Original garage vehicles. Blender CLI: blender -b -t 2 -P tools/blender/garage_vehicles.py
Coordinates authored in game metres (+Y up,+Z front), mapped to Blender (x,-z,y).
No external geometry, textures, logos, renders or dependencies. Re-runnable; owns only outputs below.
"""
import bpy, bmesh, math, json, os
from mathutils import Vector
from math import sin, cos, pi, sqrt
BASE=os.path.abspath(os.path.join(os.path.dirname(__file__),'../..'))
OUT=os.path.join(BASE,'src/public/models/garage')
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
bpy.context.preferences.filepaths.save_version=0
bpy.context.preferences.filepaths.file_preview_type='NONE'
bpy.context.scene.unit_settings.system='METRIC'
REPORT={'generator':'tools/blender/garage_vehicles.py','coordinates':'metres; glTF +Y up, +Z front; Blender (x,-z,y)','original_geometry':True,'references_observational_only':['https://www.lamborghini.com/models/revuelto','https://www.ducati.com/gb/en/bikes/panigale/panigale-v4/design'],'assets':{}}
COL=None; ROOT=None; M={}; NORMAL_AUDIT=[]
def B(p): return Vector((p[0],-p[2],p[1]))
def mat(name,col,rough=.3,metal=0,coat=0,alpha=1,emit=0):
 m=bpy.data.materials.new(name); m.use_nodes=True
 p=m.node_tree.nodes.get('Principled BSDF'); p.inputs['Base Color'].default_value=(*col,alpha)
 p.inputs['Roughness'].default_value=rough; p.inputs['Metallic'].default_value=metal
 p.inputs['Coat Weight'].default_value=coat; p.inputs['Coat Roughness'].default_value=.13
 p.inputs['Alpha'].default_value=alpha
 if alpha<1: m.surface_render_method='DITHERED'; p.inputs['Transmission Weight'].default_value=.15
 if emit: p.inputs['Emission Color'].default_value=(*col,1); p.inputs['Emission Strength'].default_value=emit
 m.diffuse_color=(*col,alpha); return m
def materials(color):
 global M
 M={'paint':mat('paint',color,.23,.32,1), 'carbon':mat('MAT_carbon',(.022,.028,.035),.29,.45,.7),'rubber':mat('MAT_rubber',(.012,.014,.016),.85),'metal':mat('MAT_brushed_alloy',(.45,.49,.55),.25,1),'rim':mat('MAT_forged_graphite',(.07,.085,.11),.23,.9,.4),'disc':mat('MAT_ceramic_disc',(.19,.21,.23),.48,.8),'brake':mat('MAT_caliper',(.95,.25,.025),.3,.4),'leather':mat('MAT_leather',(.055,.032,.024),.65),'glass':mat('MAT_tinted_glass',(.07,.14,.18),.08,.08,1,.3),'black':mat('MAT_intake',(.004,.007,.01),.7),'light':mat('MAT_LED',(.75,.91,1),.17,.2,0,1,3),'tail':mat('MAT_tail_LED',(1,.012,.018),.2,0,0,1,2),'accent':mat('MAT_accent',(.015,.25,.8),.22,.6,.8),'gold':mat('MAT_fork_titanium',(.55,.32,.09),.25,.85)}
def empty(name,pos=(0,0,0),parent=None):
 o=bpy.data.objects.new(name,None); COL.objects.link(o); o.location=B(pos); o.parent=parent
 o['asset_pivot_description']='Axle / mechanical articulation in metres' if name.startswith(('wheel','steer')) else 'Floor origin'
 return o
def mesh(name,verts,faces,ma='paint',smooth=False,parent=None):
 d=bpy.data.meshes.new('SM_'+name); d.from_pydata([B(v) for v in verts],[],faces); d.update()
 # Orient open skins explicitly; mirrored panels must reverse their winding.
 def expected(c):
  x,y,z=c.x,c.z,-c.y  # Blender -> game coordinates
  if name=='sculpted_monocoque':return B((x,y-.35,0))
  if name=='fuel_tank':return B((x,y-.73,0))
  if name=='floating_tail':return B((x,y-.75,0))
  if name=='front_fender':return B((0,y-.33,z-.74))
  if name in ['full_fairing','side_window','side_intake','fairing_vent','blue_painted_shoulder','fairing_lower_accent']:return B((1 if x>0 else -1,0,0))
  if name in ['aero_winglet']:return B((0,1,0))
  if name in ['windscreen','bubble_screen','nose_bridge']:return B((0,1,1))
  if name=='rear_glass':return B((0,1,-1))
  if name=='bumper_fascia':return B((0,0,1 if z>0 else -1))
  if name=='front_intake':return B((0,0,1))
  if name in ['mirror_glass','touchscreen','TFT_lit']:return B((0,0,-1))
  return None
 flipped=0
 for poly in d.polygons:
  hint=expected(poly.center)
  if hint is not None and poly.normal.dot(hint)<0:poly.flip();flipped+=1
 d.update()
 # Repair closed primitive winding consistently, then force positive volume.
 bm=bmesh.new();bm.from_mesh(d)
 closed=bool(bm.edges) and all(e.is_manifold for e in bm.edges)
 if closed:
  bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
  if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=list(bm.faces))
  bm.to_mesh(d);d.update()
 bm.free()
 # Triangulate before computing split normals: nonplanar quads at pipe bends
 # otherwise acquire normals that disagree with the exporter's triangles.
 bm=bmesh.new();bm.from_mesh(d);bmesh.ops.triangulate(bm,faces=list(bm.faces));bm.to_mesh(d);bm.free();d.update()
 for poly in d.polygons:
  hint=expected(poly.center)
  if hint is not None and poly.normal.dot(hint)<0:poly.flip();flipped+=1
 d.update()
 wrong=sum(expected(poly.center) is not None and poly.normal.dot(expected(poly.center)) < -1e-7 for poly in d.polygons)
 assert wrong==0,(name,'inward exterior faces',wrong)
 NORMAL_AUDIT.append({'part':name,'closed_primitive':closed,'open_faces_reoriented':flipped,'inward_exterior_faces':wrong})
 o=bpy.data.objects.new('SM_'+name,d); COL.objects.link(o); o.data.materials.append(M[ma]); o.parent=ROOT
 if smooth:
  for p in d.polygons:p.use_smooth=True
  d.set_sharp_from_angle(angle=math.radians(48))
 if parent: reparent(o,parent)
 return o
def world_position(o):
 v=o.location.copy(); p=o.parent
 while p is not None: v+=p.location; p=p.parent
 return v
def reparent(o,p):
 w=world_position(o); o.parent=p; o.location=w-world_position(p)
 return o
def box(name,pos,size,ma='carbon',bevel=0,parent=None):
 x,y,z=pos; a,b,c=[v/2 for v in size]
 vs=[(x+i*a,y+j*b,z+k*c) for i,j,k in [(-1,-1,-1),(-1,-1,1),(-1,1,-1),(-1,1,1),(1,-1,-1),(1,-1,1),(1,1,-1),(1,1,1)]]
 o=mesh(name,vs,[(0,4,6,2),(1,3,7,5),(0,1,5,4),(2,6,7,3),(0,2,3,1),(4,5,7,6)],ma,parent=parent)
 if bevel:
  mod=o.modifiers.new('Soft manufactured edges','BEVEL'); mod.width=bevel; mod.segments=3
  bpy.context.view_layer.objects.active=o; bpy.ops.object.modifier_apply(modifier=mod.name)
  bm=bmesh.new();bm.from_mesh(o.data);bmesh.ops.triangulate(bm,faces=list(bm.faces));bm.to_mesh(o.data);bm.free();o.data.update()
 return o
def tube(name,pts,r,ma='metal',n=10,parent=None):
 vs=[]; previous_axis=None
 for i,p in enumerate(pts):
  tangent=Vector(pts[min(i+1,len(pts)-1)])-Vector(pts[max(0,i-1)])
  tangent.normalize()
  a=previous_axis-tangent*previous_axis.dot(tangent) if previous_axis is not None else tangent.cross(Vector((0,1,0)))
  if a.length<.01:a=tangent.cross(Vector((1,0,0)))
  a.normalize(); previous_axis=a.copy(); b=tangent.cross(a)
  for j in range(n):vs.append(Vector(p)+r*(cos(2*pi*j/n)*a+sin(2*pi*j/n)*b))
 fs=[tuple(range(n-1,-1,-1)),tuple((len(pts)-1)*n+j for j in range(n))]
 fs += [(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j) for i in range(len(pts)-1) for j in range(n)]
 return mesh(name,vs,fs,ma,True,parent)
def panel(name,pts,ma='paint',parent=None):return mesh(name,pts,[tuple(range(len(pts)))],ma,parent=parent)
def lathe(name,center,profile,ma='rubber',n=64,parent=None):
 x,y,z=center; vs=[(x+ax,y+r*cos(2*pi*j/n),z+r*sin(2*pi*j/n)) for ax,r in profile for j in range(n)]
 fs=[(i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j) for i in range(len(profile)-1) for j in range(n)]
 return mesh(name,vs,[tuple(reversed(f)) for f in fs],ma,True,parent)
def ellipsoid(name,pos,scale,ma='paint',parent=None):
 vs=[]; fs=[]; n=32; rings=16
 for i in range(rings+1):
  a=pi*i/rings
  for j in range(n):
   t=2*pi*j/n; vs.append((pos[0]+scale[0]*sin(a)*cos(t),pos[1]+scale[1]*cos(a),pos[2]+scale[2]*sin(a)*sin(t)))
 for i in range(rings):
  for j in range(n):fs.append((i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j))
 return mesh(name,vs,fs,ma,True,parent)
def wheel(name,pos,r=.35,width=.27,bike=False):
 p=empty(name,pos,ROOT); x,y,z=pos
 lathe(name+'_tire',pos,[(-width*.5,r*.77),(-width*.53,r*.9),(-width*.36,r*.99),(0,r),(width*.36,r*.99),(width*.53,r*.9),(width*.5,r*.77)],parent=p)
 lathe(name+'_rim',pos,[(-width*.47,r*.76),(-width*.47,r*.8),(width*.47,r*.8),(width*.47,r*.76)],'rim',parent=p)
 for side in [-1,1]:
  xx=x+side*width*.47
  lathe(name+'_rotor', (xx-side*.035,y,z),[(-.009,r*.28),(-.009,r*.65),(.009,r*.65),(.009,r*.28)],'disc',48,p)
  lathe(name+'_hub',(xx,y,z),[(-.018,.005),(-.018,r*.19),(.018,r*.19),(.018,.005)],'metal',32,p)
  for j in range(5 if not bike else 7):
   t=2*pi*j/(5 if not bike else 7)
   for offset in ([-.07,.07] if not bike else [0]):
    tube(name+'_spoke',[(xx,y+r*.16*cos(t),z+r*.16*sin(t)),(xx,y+r*.74*cos(t+offset),z+r*.74*sin(t+offset))],.018 if not bike else .012,'metal',6,p)
  for j in range(18):
   t=j*2*pi/18
   lathe(name+'_disc_drill',(xx+side*.012,y+r*.52*cos(t),z+r*.52*sin(t)),[(-.001,0),(-.001,.009),(.001,.009),(.001,0)],'black',6,p)
  box(name+'_caliper',(xx,y+.06,z-r*.52),(.07,.14,.08),'brake',.015)
 # Fine longitudinal tread shoulder slashes.
 for j in range(32):
  t=j*2*pi/32
  tube(name+'_tread',[(x-width*.38,y+r*.975*cos(t),z+r*.975*sin(t)),(x-width*.2,y+r*.992*cos(t+.025),z+r*.992*sin(t+.025))],.002,'black',4,p)
 return p

def interp(rows,z):
 for i in range(len(rows)-1):
  if rows[i][0]<=z<=rows[i+1][0]:
   t=(z-rows[i][0])/(rows[i+1][0]-rows[i][0]); return [rows[i][j]*(1-t)+rows[i+1][j]*t for j in range(1,len(rows[i]))]
 return rows[0][1:] if z<rows[0][0] else rows[-1][1:]
def car(angular):
 # Body shell: crown / shoulder / side / rocker; actual wheel opening boundaries.
 rows=[(-2.35,.83,.65),(-2.1,.97,.72),(-1.4,1,.77),(-.8,.94,.68),(.2,.9,.65),(1.4,.98,.76),(2.0,.94,.58),(2.35,.8,.46)] if angular else [(-2.35,.8,.58),(-2.1,.95,.7),(-1.4,.99,.78),(-.7,.92,.69),(.4,.91,.62),(1.4,.98,.74),(2,.92,.55),(2.35,.72,.43)]
 vs=[]; fs=[]; count=100
 for i in range(count+1):
  z=-2.35+4.7*i/count; w,h=interp(rows,z)
  arch=max([.35+sqrt(max(0,.405**2-(z-a)**2)) if abs(z-a)<.405 else .13 for a in [-1.4,1.4]])
  center=h-(.10 if abs(z)>1 else .02)
  if not angular:center+=.025*cos(z*2)
  ring=[(-w*.98,arch,z),(-w,max(h-.04,arch+.018),z),(-w*.79,max(h+.025,arch+.035),z),(-w*.4,center+.015,z),(0,center,z),(w*.4,center+.015,z),(w*.79,max(h+.025,arch+.035),z),(w,max(h-.04,arch+.018),z),(w*.98,arch,z)]
  vs+=ring
 for i in range(count):
  for j in range(8):fs.append((i*9+j,i*9+j+1,(i+1)*9+j+1,(i+1)*9+j))
 mesh('sculpted_monocoque',vs,[tuple(reversed(f)) for f in fs],'paint',True)
 for zz,ww,hh in [(2.35,.8 if angular else .72,.46 if angular else .43),(-2.35,.83 if angular else .8,.65 if angular else .58)]:
  panel('bumper_fascia',[(-ww,.16,zz),(ww,.16,zz),(ww,hh-.04,zz),(0,hh-.1,zz),(-ww,hh-.04,zz)],'paint')
 box('undertray',(0,.14,0),(1.68,.07,4.4),'carbon',.02)
 for s in [-1,1]:
  # Arch liners and intentional opening trim, independent from rotating wheel.
  for a in [-1.4,1.4]:
   pts=[(s*.982,.35+.412*sin(t),a+.412*cos(t)) for t in [pi*i/32 for i in range(33)]]
   tube('wheel_arch_lip',pts,.014,'carbon',8)
  box('side_skirt',(s*.94,.18,0),(.12,.11,1.9),'carbon',.025)
  # Deep sculpted side scoop and door shut line.
  panel('side_intake',[(s*.956,.27,-.95),(s*.967,.65,-.92),(s*.93,.66,-.38),(s*.944,.36,-.55)],'black')
  tube('intake_blade',[(s*.97,.3,-.91),(s*.98,.65,-.92),(s*.94,.67,-.4)],.018,'paint')
  tube('door_seam',[(s*.943,.24,-.4),(s*.944,.64,-.5),(s*.897,.7,.61),(s*.92,.27,.7)],.004,'black',6)
  box('flush_handle',(s*.947,.64,-.3),(.013,.018,.15),'metal',.004)
 # Cabin glass with separate roof and body pillars; two distinctly different roof profiles.
 zf=.83 if angular else 1.0; zr=-.72 if angular else -.92; roofF=.15 if angular else .28; roofR=-.55 if angular else -.55
 top=1.19 if angular else 1.17
 panel('windscreen',[(-.78,.71,zf),(.78,.71,zf),(.64,top,roofF),(-.64,top,roofF)],'glass')
 box('roof',(0,top-.014,(roofF+roofR)/2),(1.28,.028,roofF-roofR),'paint',.012)
 panel('rear_glass',[(-.64,top,roofR),(.64,top,roofR),(.77,.73,zr),(-.77,.73,zr)],'glass')
 for s in [-1,1]:
  panel('side_window',[(s*.79,.72,zf),(s*.64,top,roofF),(s*.64,top,roofR),(s*.79,.72,zr)],'glass')
  for a,b in [((s*.79,.71,zf),(s*.64,top,roofF)),((s*.64,top,roofR),(s*.79,.71,zr)),((s*.79,.71,zr),(s*.79,.71,zf))]:tube('cabin_frame',[a,b],.025,'paint')
  tube('mirror_stalk',[(s*.78,.77,.62),(s*1.01,.81,.64)],.018,'carbon')
  ellipsoid('aero_mirror',(s*1.035,.83,.63),(.12,.045,.085),'carbon')
  panel('mirror_glass',[(s*.96,.811,.56),(s*1.11,.811,.56),(s*1.11,.85,.56),(s*.96,.85,.56)],'metal')
 # Interior sits below transparent windows.
 box('cabin_floor',(0,.38,-.05),(1.5,.12,1.65),'black',.03)
 box('dashboard',(0,.68,.58),(1.43,.15,.3),'leather',.055)
 for s in [-1,1]:
  box('seat_base',(s*.4,.48,-.24),(.43,.12,.55),'leather',.045)
  box('bucket_back',(s*.4,.68,-.52),(.43,.46,.12),'leather',.05)
  box('headrest',(s*.4,.94,-.53),(.24,.17,.1),'leather',.04)
  for ss in [-1,1]:tube('seat_bolster',[(s*.4+ss*.2,.5,-.05),(s*.4+ss*.2,.56,-.45),(s*.4+ss*.18,.85,-.5)],.035,'carbon')
 box('console',(0,.55,0),(.19,.25,.85),'carbon',.025)
 panel('touchscreen',[(-.1,.72,.51),(.1,.72,.51),(.1,.82,.56),(-.1,.82,.56)],'accent')
 p=empty('steeringw',(-.4,.76,.38),ROOT)
 tube('steering_rim',[(-.4+.135*cos(i*2*pi/40),.76+.12*sin(i*2*pi/40),.38) for i in range(41)],.015,'leather',10,p)
 for t in [0,pi,1.5*pi]:tube('steering_spoke',[(-.4,.76,.38),(-.4+.13*cos(t),.76+.11*sin(t),.38)],.012,'metal',8,p)
 # Front apertures, distinctive DRLs, rear diffuser and signature lamps.
 for s in [-1,1]:
  panel('front_intake',[(s*.18,.2,2.355),(s*.76,.2,2.355),(s*.81,.39,2.355),(s*.32,.42,2.355)],'black')
  if angular:
   paths=[[(s*.42,.48,2.23),(s*.68,.5,2.18),(s*.85,.57,2.02)],[(s*.68,.5,2.18),(s*.76,.42,2.24)]]
  else:paths=[[(s*.3,.48,2.29),(s*.58,.51,2.23),(s*.83,.56,2.1)]]
  for path in paths:tube('daylight_signature',path,.014,'light',8)
  tube('rear_light',[(s*.12,.62,-2.357),(s*.55,.63,-2.357),(s*.81,.59,-2.34)],.018,'tail',8)
  for j in range(5):box('rear_vent',(s*(.22+j*.12),.46,-2.354),(.075,.16,.018),'black',.008)
 box('front_splitter',(0,.15,2.18),(1.85,.045,.4),'carbon',.02)
 for x in [-.65,-.32,0,.32,.65]:box('diffuser_fin',(x,.19,-2.12),(.025,.15,.46),'carbon',.008)
 if angular:
  for s in [-1,1]:tube('exhaust',[(s*.18,.49,-2.18),(s*.18,.49,-2.4)],.07,'metal',16)
  for z in [-1.85,-1.7,-1.55,-1.4,-1.25,-1.1]:box('engine_louvre',(0,.79,z),(1.2,.035,.06),'carbon',.008)
 else:
  box('active_spoiler',(0,.86,-1.99),(1.65,.045,.26),'carbon',.035)
  for s in [-1,1]:box('spoiler_mount',(s*.55,.76,-1.95),(.055,.19,.1),'metal',.01)
 for s,side in [(-1,'l'),(1,'r')]:
  for z,end in [(1.4,'f'),(-1.4,'r')]:wheel('wheel_'+side+end,(s*.86,.35,z))

def bike(dark):
 # Two different tank, fairing and tail constructions, not palette variants.
 wheel('wheel_r',(0,.33,-.74),.33,.18,True)
 fw=wheel('wheel_f',(0,.33,.74),.33,.13,True)
 steer=empty('steer',(0,.91,.4),ROOT); reparent(fw,steer)
 for o in list(COL.objects):
  if o.name.startswith('SM_wheel_f_caliper'): reparent(o,steer)
 for s in [-1,1]:
  tube('fork_slider',[(s*.105,.33,.74),(s*.105,.69,.56)],.026,'metal',16,steer)
  tube('fork_stanchion',[(s*.105,.57,.62),(s*.105,1.02,.38)],.022,'gold',16,steer)
  tube('clipon',[(s*.105,.97,.4),(s*.31,.99,.31)],.019,'metal',12,steer)
  tube('grip',[(s*.23,.99,.34),(s*.36,.99,.28)],.025,'rubber',12,steer)
  tube('brake_lever',[(s*.25,.99,.37),(s*.35,.99,.33)],.007,'metal',8,steer)
  tube('swingarm',[(s*.12,.33,-.74),(s*.15,.44,-.18),(s*.14,.52,.02)],.045,'metal')
  tube('frame_spar',[(s*.16,.49,-.22),(s*.18,.74,-.06),(s*.16,.88,.37)],.035,'rim')
  tube('footpeg',[(s*.17,.44,-.22),(s*.29,.44,-.22)],.014,'metal')
  box('rearset',(s*.19,.48,-.2),(.03,.13,.15),'metal',.015)
 # Engine cases visible through functional fairing openings.
 ellipsoid('engine',(0,.46,.03),(.2,.21,.25),'metal')
 for s in [-1,1]:lathe('engine_clutch',(s*.205,.44,-.02),[(-.018,.01),(-.018,.105),(.018,.105),(.018,.01)],'rim',40)
 tube('rear_shock',[(0,.43,-.5),(0,.72,-.23)],.03,'gold',12)
 tube('chain', [(-.13,.35,-.74),(-.13,.28,-.68),(-.13,.35,-.12),(-.13,.41,-.2),(-.13,.35,-.74)],.009,'metal',6)
 # Tank tapered longitudinal loft, rounded red or sharply ridged carbon.
 rows=[(-.36,.115,.78),(-.24,.21,.9),(.02,.235,1.0),(.23,.19,.98),(.38,.105,.85)] if not dark else [(-.35,.12,.79),(-.18,.23,.96),(.10,.24,1.02),(.29,.17,.92),(.39,.09,.82)]
 vs=[]; fs=[]; n=14 if dark else 24
 for z,w,h in rows:
  for j in range(n):
   a=2*pi*j/n; vs.append((w*sin(a),.73+(h-.73)*cos(a),z))
 for i in range(len(rows)-1):
  for j in range(n):fs.append((i*n+j,i*n+(j+1)%n,(i+1)*n+(j+1)%n,(i+1)*n+j))
 mesh('fuel_tank',vs,fs,'carbon' if dark else 'paint',True)
 tube('fuel_cap',[(0,1.002,.065),(0,1.015,.065)],.045,'metal',24)
 box('rider_seat',(0,.7975,-.1),(.31,.045,.30),'leather',.035)
 # Upswept narrow tail leaves rear tire open; rider seat remains y .82,z -.1.
 tail=[(-.72,.065,.99),(-.55,.14,.95),(-.31,.16,.85),(-.23,.145,.82)] if dark else [(-.84,.055,.94),(-.59,.13,.91),(-.31,.155,.85),(-.23,.145,.82)]
 vs=[]
 for z,w,h in tail:vs += [(-w,h-.065,z),(-w,h,z),(0,h+.025,z),(w,h,z),(w,h-.065,z)]
 fs=[(i*5+j,i*5+j+1,(i+1)*5+j+1,(i+1)*5+j) for i in range(3) for j in range(4)]
 mesh('floating_tail',vs,fs,'carbon' if dark else 'paint',not dark)
 tube('tail_signature',[(-.055,.94 if not dark else .99,-.76 if not dark else -.68),(0,.96 if not dark else 1.01,-.78 if not dark else -.70),(.055,.94 if not dark else .99,-.76 if not dark else -.68)],.012,'tail',8)
 # Full fairing side skins: sculpted nose, radiator throat, belly pan and side aperture.
 for s in [-1,1]:
  pts=[(s*.08,.25,.36),(s*.20,.28,-.3),(s*.24,.55,-.2),(s*.27,.73,.05),(s*.30,.89,.44),(s*.19,.96,.83),(s*.08,.81,.94),(s*.16,.57,.56)]
  if dark:pts=[(s*.08,.24,.38),(s*.18,.29,-.28),(s*.22,.51,-.18),(s*.26,.67,.15),(s*.31,.91,.39),(s*.20,.97,.84),(s*.10,.8,.94),(s*.17,.54,.54)]
  # Triangular side strips form real inward-turned panels rather than flat slabs.
  center=(s*.235,.60,.24); verts=pts+[center]; faces=[(i,(i+1)%len(pts),8) for i in range(len(pts))]
  mesh('full_fairing',verts,faces,'carbon' if dark else 'paint',True)
  panel('fairing_vent',[(s*.251,.5,.05),(s*.281,.71,.19),(s*.279,.72,.39),(s*.22,.48,.32)],'black')
  tube('vent_trim',[(s*.255,.5,.05),(s*.285,.72,.19),(s*.282,.73,.4)],.012,'accent' if dark else 'carbon')
  tube('eye_LED',[(s*.07,.86,.925),(s*.17,.88,.90),(s*.24,.91,.77)],.01,'light',8)
  tube('mirror_stem',[(s*.19,.99,.62),(s*.32,1.09,.58)],.01,'carbon',8,steer)
  ellipsoid('mirror',(s*.34,1.1,.57),(.055,.025,.045),'carbon',steer)
  if dark:
   panel('blue_painted_shoulder',[(s*.273,.74,.07),(s*.312,.92,.39),(s*.205,.98,.80),(s*.267,.83,.37)],'paint')
   for h in [.69,.79]:
    panel('aero_winglet',[(s*.25,h,.58),(s*.37,h+.015,.54),(s*.36,h+.015,.27),(s*.25,h,.32)],'accent' if h>.7 else 'carbon')
    tube('winglet_fence',[(s*.37,h,.54),(s*.37,h+.045,.5),(s*.36,h+.045,.27)],.008,'carbon')
  else:
   panel('fairing_lower_accent',[(s*.15,.26,-.25),(s*.21,.29,-.16),(s*.13,.3,.37),(s*.09,.27,.38)],'carbon')
 # Tinted double bubble windscreen rises from nose to cockpit.
 mesh('bubble_screen',[(-.19,.96,.82),(0,.97,.89),(.19,.96,.82),(-.15,1.17,.48),(0,1.21,.5),(.15,1.17,.48)],[(0,1,4,3),(1,2,5,4)],'glass',True)
 panel('nose_bridge',[(-.19,.96,.83),(.19,.96,.83),(.09,.82,.95),(-.09,.82,.95)],'carbon' if dark else 'paint')
 box('radiator',(0,.62,.47),(.29,.3,.055),'black',.02)
 for i in range(10):box('radiator_fin',(0,.5+i*.025,.505),(.27,.006,.009),'metal')
 box('instrument_TFT',(0,1.035,.36),(.17,.09,.028),'black',.012,steer)
 panel('TFT_lit',[(-.068,1.005,.341),(.068,1.005,.341),(.068,1.066,.341),(-.068,1.066,.341)],'accent',steer)
 # Curved front hugger parented to steering assembly.
 for s in [-1,1]:tube('front_fender_edge',[(s*.082,.33+.355*sin(t),.74+.355*cos(t)) for t in [pi*(.15+.7*i/20) for i in range(21)]],.015,'carbon',8,steer)
 mesh('front_fender',[(x,.33+.35*sin(t),.74+.35*cos(t)) for t in [pi*(.15+.7*i/20) for i in range(21)] for x in [-.085,.085]],[(2*i,2*i+1,2*i+3,2*i+2) for i in range(20)],'carbon',True,steer)
 # Distinct exhaust routing: compact low red-bike outlet / high twin dark-bike outlets.
 tube('headers',[(.12,.45,.2),(.14,.25,.23),(.15,.2,-.2),(.2,.3,-.42)],.025,'metal',12)
 if dark:
  for s in [-1,1]:tube('undertail_exhaust',[(s*.13,.55,-.3),(s*.15,.8,-.57),(s*.15,.85,-.77)],.047,'metal',16);tube('exhaust_bore',[(s*.15,.85,-.773),(s*.15,.85,-.79)],.033,'black',16)
 else:
  tube('low_exhaust',[(.2,.3,-.35),(.25,.32,-.58)],.063,'metal',20)
  tube('exhaust_bore',[(.25,.32,-.582),(.25,.32,-.596)],.044,'black',16)

def consolidate():
 # Merge by material and articulation: few draw calls without losing wheel pivots.
 bpy.context.view_layer.update()
 groups={}
 for o in list(COL.objects):
  if o.type=='MESH': groups.setdefault((o.parent,o.data.materials[0]),[]).append(o)
 for (parent,material),objects in groups.items():
  if len(objects)<2:continue
  vs=[];fs=[];smooth=[];sharp=set()
  for o in objects:
   offset=len(vs); vs += [o.matrix_local@v.co for v in o.data.vertices]
   fs += [tuple(offset+i for i in f.vertices) for f in o.data.polygons]
   smooth += [f.use_smooth for f in o.data.polygons]
   sharp.update(tuple(sorted(offset+i for i in e.vertices)) for e in o.data.edges if e.use_edge_sharp)
  d=bpy.data.meshes.new('SM_batch');d.from_pydata(vs,[],fs);d.materials.append(material);d.update()
  merged=bpy.data.objects.new('SM_'+parent.name+'_'+material.name,d);COL.objects.link(merged);merged.parent=parent
  for poly,sm in zip(d.polygons,smooth):poly.use_smooth=sm
  for edge in d.edges:edge.use_edge_sharp=tuple(sorted(edge.vertices)) in sharp
  for o in objects:
   old=o.data;bpy.data.objects.remove(o,do_unlink=True)
   if old.users==0:bpy.data.meshes.remove(old)

def export_asset(name,color,builder):
 global COL,ROOT
 COL=bpy.data.collections.new('COL_'+name); bpy.context.scene.collection.children.link(COL)
 ROOT=empty('SM_'+name+'_root'); materials(color); NORMAL_AUDIT.clear(); builder(); consolidate()
 # glTF receives its own canonical paint material name, each export is self-contained.
 for k,m in M.items():
  if k=='paint':m.name='paint'
 bpy.context.view_layer.update()
 objs=list(COL.objects); tris=0; verts=[]
 for o in objs:
  if o.type=='MESH':
   o.data.calc_loop_triangles();tris+=len(o.data.loop_triangles)
   verts += [o.matrix_world@v.co for v in o.data.vertices]
 mn=[min(v[i] for v in verts) for i in range(3)];mx=[max(v[i] for v in verts) for i in range(3)]
 assert abs(mn[2])<1e-6, (name, 'floor must be Y0',mn[2])
 required=['wheel_lf','wheel_rf','wheel_lr','wheel_rr','steeringw'] if name in ['astra','vela'] else ['wheel_f','wheel_r','steer']
 assert all(any(o.name==n for o in objs) for n in required), (name,'missing animation node')
 assert not any('pivot' in o for o in objs)
 assert any(o.type=='MESH' and M['paint'] in o.data.materials[:] for o in objs), (name,'paint must be assigned')
 path=os.path.join(OUT,name+'.glb')
 bpy.ops.object.select_all(action='DESELECT')
 for o in objs:o.select_set(True)
 bpy.context.view_layer.objects.active=ROOT
 bpy.ops.export_scene.gltf(filepath=path,use_selection=True,export_format='GLB',export_yup=True,export_apply=True,export_extras=True,export_materials='EXPORT')
 REPORT['assets'][name]={'triangles':tris,'mesh_count':sum(o.type=='MESH' for o in objs),'bytes':os.path.getsize(path),'bounds':{'min':[mn[0],mn[2],-mx[1]],'max':[mx[0],mx[2],-mn[1]],'size':[mx[0]-mn[0],mx[2]-mn[2],mx[1]-mn[1]]},'nodes':[o.name for o in objs if o.type=='EMPTY'],'materials':[m.name for m in M.values()],'budget_triangles':90000 if name in ['astra','vela'] else 45000,'normal_validation':{'closed_primitives_recalculated':sum(p['closed_primitive'] for p in NORMAL_AUDIT),'open_faces_reoriented':sum(p['open_faces_reoriented'] for p in NORMAL_AUDIT),'inward_exterior_faces':sum(p['inward_exterior_faces'] for p in NORMAL_AUDIT),'body_shading':'smooth with 48-degree sharp creases','roof':'closed 28mm shell; outward top and underside' if name in ['astra','vela'] else None}}
 # Rename stored paint after export so next asset can take the exact canonical name.
 M['paint'].name='MAT_'+name+'_paint'
 for o in objs:
  if o.type=='EMPTY' and o!=ROOT:o.name=name+'_'+o.name
 print('GARAGE EXPORTED',name,tris,os.path.getsize(path),flush=True)

os.makedirs(OUT,exist_ok=True)
export_asset('astra',(.8,.24,.025),lambda:car(True))
export_asset('vela',(.16,.48,.54),lambda:car(False))
export_asset('strada',(.65,.018,.025),lambda:bike(False))
export_asset('tempest',(.02,.08,.3),lambda:bike(True))
bpy.ops.object.select_all(action='DESELECT')
bpy.ops.wm.save_as_mainfile(filepath=os.path.join(BASE,'tools/blender/garage-vehicles.blend'),compress=True)
REPORT['blend_bytes']=os.path.getsize(os.path.join(BASE,'tools/blender/garage-vehicles.blend'))
REPORT['combined_bytes']=REPORT['blend_bytes']+sum(a['bytes'] for a in REPORT['assets'].values())
assert REPORT['combined_bytes']<=15000000
for a in REPORT['assets'].values():assert a['triangles']<=a['budget_triangles']
with open(os.path.join(BASE,'docs/qa/garage-vehicles-validation.json'),'w') as f:json.dump(REPORT,f,indent=2)
print('GARAGE ALL COMPLETE',REPORT['combined_bytes'],flush=True)
