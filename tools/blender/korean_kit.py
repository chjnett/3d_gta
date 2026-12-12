"""Korean environment kit, modeled from the user's Han River style sheet.
Original geometry; metres; +z forward after glTF export. Root assets overlap
at the origin deliberately: the runtime instances each root separately.
blender -b --factory-startup -P tools/blender/korean_kit.py -- out.glb out.blend
"""
import bpy, math, sys
from mathutils import Vector
args = sys.argv[sys.argv.index('--') + 1:]
bpy.ops.wm.read_factory_settings(use_empty=True)

def material(name, color, rough=.7, metal=0):
    m = bpy.data.materials.new(name); m.diffuse_color = (*color, 1); m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF'); p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough; p.inputs['Metallic'].default_value = metal
    return m
M = {
 'concrete':material('kit_concrete',(.53,.50,.43)), 'plaster':material('kit_plaster',(.76,.70,.55)),
 'brick':material('kit_brick',(.39,.15,.09)), 'metal':material('kit_metal',(.25,.29,.30),.35,.65),
 'white':material('kit_ivory',(.86,.85,.73)), 'glass':material('kit_window',(.07,.15,.19),.19,.35),
 'orange':material('kit_orange_canvas',(.9,.22,.035)), 'green':material('kit_green_canvas',(.12,.29,.14)),
 'wood':material('kit_wood',(.34,.19,.08)), 'blue':material('kit_blue_tank',(.025,.28,.51),.4),
 'rubber':material('kit_dark',(.035,.04,.037)), 'leaf':material('kit_foliage',(.18,.32,.10)),
}
root = None
def asset(name):
    global root
    root = bpy.data.objects.new(name, None); bpy.context.collection.objects.link(root)
def finish(ob, name, mat):
    ob.name = root.name + '__' + name; ob.data.materials.append(M[mat]); ob.parent = root
    return ob
def box(name, xyz, size, mat, bevel=0):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz); ob=bpy.context.object
    ob.scale=size; bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    if bevel:
        mod=ob.modifiers.new('edge_radius','BEVEL'); mod.width=bevel; mod.segments=2
    return finish(ob,name,mat)
def cyl(name, xyz, radius, depth, mat, vertices=12):
    bpy.ops.mesh.primitive_cylinder_add(vertices=vertices,radius=radius,depth=depth,location=xyz)
    return finish(bpy.context.object,name,mat)
def beam(name,a,b,width,mat):
    a,b=Vector(a),Vector(b); ob=box(name,(a+b)/2,(width,width,(b-a).length),mat)
    ob.rotation_euler=(b-a).to_track_quat('Z','Y').to_euler(); return ob

for kind in ('old','modern'):
    asset('window_'+kind)
    h=1.4 if kind=='old' else 1.85
    box('reveal',(0,0,h/2),(1.48,.14,h+.14),'concrete' if kind=='old' else 'metal')
    box('pane',(0,-.09,h/2),(1.3,.025,h-.06),'glass')
    for x in (-.69,0,.69): box('mullion',(x,-.13,h/2),(.045,.065,h+.04),'white' if kind=='old' else 'metal')
    for z in (0,h): box('frame',(0,-.13,z),(1.45,.07,.06),'white')
    box('sill',(0,-.19,-.04),(1.58,.38,.10),'concrete')

asset('balcony')
box('slab',(0,-.44,0),(2.35,1.0,.13),'concrete')
for x in (-1.08,1.08): beam('post',(x,-.87,.08),(x,-.87,.95),.035,'metal')
beam('top',(-1.12,-.87,.95),(1.12,-.87,.95),.045,'metal')
for i in range(12): beam('picket',(-1.04+i*.19,-.87,.12),(-1.04+i*.19,-.87,.9),.018,'metal')

asset('ac')
box('unit',(0,-.24,.27),(.78,.42,.54),'white',.025)
for i in range(7): box('grille',(-.18,-.46,.07+i*.06),(.36,.025,.014),'metal')
fan=cyl('fan',(.22,-.46,.27),.18,.025,'metal',20); fan.rotation_euler.x=math.pi/2
for x in (-.28,.28): box('bracket',(x,-.18,-.06),(.045,.45,.04),'metal')

asset('tank')
for x in (-.32,.32):
    for y in (-.32,.32): box('stand',(x,y,.28),(.045,.045,.56),'metal')
cyl('water',(0,0,.9),.48,1.0,'blue',20); cyl('lid',(0,0,1.43),.51,.08,'blue',20)
for z in (.55,.78,1.02,1.25): cyl('rib',(0,0,z),.49,.035,'blue',20)
beam('pipe',(.38,0,.45),(.38,0,.05),.045,'white')

for color in ('orange','green'):
    asset('awning_'+color)
    for i in range(12):
        ob=box('stripe',(-1.375+i*.25,-.6,2.65),(.25,1.25,.055),color if i%2==0 else 'white')
        ob.rotation_euler.x=.18
    box('valance',(0,-1.22,2.50),(3,.06,.22),color)
    for x in (-1.4,1.4): beam('brace',(x,-.03,2.1),(x,-1.2,2.6),.025,'metal')

asset('shopfront')
box('frame',(0,-.04,1.1),(2.95,.14,2.2),'metal')
box('glazing',(0,-.13,1.15),(2.8,.025,1.9),'glass')
for x in (-1.42,-.44,.44,1.42): box('mullion',(x,-.17,1.1),(.045,.055,2.2),'white')
box('step',(0,-.32,.04),(3.05,.65,.08),'concrete')
for x in (-1.10,1.1):
    box('crate',(x,-.55,.32),(.45,.45,.48),'green')
    box('produce',(x,-.55,.59),(.40,.40,.08),'leaf')

asset('bench')
for i in range(5): box('seat',(0,-.22+i*.105,.48),(1.8,.085,.065),'wood',.012)
for z in (.72,.89,1.06): box('back',(0,.25,z),(1.8,.07,.13),'wood',.012)
for x in (-.67,.67):
    beam('foot',(x,-.25,0),(x,-.25,.5),.065,'metal'); beam('backleg',(x,.25,0),(x,.25,1.08),.065,'metal')

asset('tree')
cyl('trunk',(0,0,1.6),.13,3.2,'wood')
for xyz,r in [((0,0,3.7),1.35),((.65,.2,3.2),.95),((-.6,-.2,3.3),1.0)]:
    bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1,radius=r,location=xyz); finish(bpy.context.object,'crown','leaf')

asset('streetlamp')
cyl('base',(0,0,.12),.18,.24,'metal'); cyl('pole',(0,0,2.6),.055,5.2,'metal')
beam('arm',(0,0,5.2),(0,-.7,5.35),.07,'metal'); box('lamp',(0,-.72,5.32),(.28,.5,.10),'white')

asset('kiosk')
box('shell',(0,0,1.45),(3.2,2.8,2.9),'plaster',.045)
box('roof',(0,0,3.0),(3.5,3.1,.17),'concrete')
box('shopwindow',(-.45,-1.42,1.5),(1.6,.05,1.5),'glass')
box('door',(.98,-1.44,1.18),(.72,.06,2.35),'metal')
for x in (-1.25,.4): box('frame',(x,-1.47,1.5),(.045,.05,1.6),'white')
box('orange_band',(0,-1.49,2.68),(3.3,.12,.35),'orange')

asset('pocha')
for x in (-1.65,1.65):
    for y in (-1,1): cyl('pole',(x,y,1.3),.035,2.6,'metal')
verts=[(-1.8,-1.15,2.55),(1.8,-1.15,2.55),(1.8,1.15,2.55),(-1.8,1.15,2.55),(-1.8,0,3.0),(1.8,0,3.0)]
mesh=bpy.data.meshes.new('canvas'); mesh.from_pydata(verts,[],[(0,1,5,4),(4,5,2,3),(0,4,3),(1,2,5)])
ob=bpy.data.objects.new('canopy',mesh); bpy.context.collection.objects.link(ob); finish(ob,'canopy','orange')
box('counter',(0,0,1.05),(3,1,.09),'metal')
for x in (-1.1,0,1.1):
    cyl('stool',(x,-.95,.55),.19,.08,'orange'); cyl('leg',(x,-.95,.27),.025,.54,'metal')
for x in (-.8,-.25,.35): cyl('pot',(x,0,1.22),.16,.25,'metal')

asset('stairs')
for i in range(16): box('step',(0,i*.24,.1+i*.2),(1.3,.26,.2),'concrete')
for x in (-.61,.61):
    beam('handrail',(x,-.1,1.0),(x,3.9,4.2),.035,'metal')
    for i in (0,5,10,15): beam('post',(x,i*.24,.2+i*.2),(x,i*.24,1.0+i*.2),.025,'metal')

asset('roofhut')
box('room',(0,0,.85),(2.2,2.0,1.7),'brick'); box('cap',(0,0,1.76),(2.4,2.2,.14),'concrete')
box('door',(0,-1.02,.65),(.7,.04,1.3),'green')

for ob in bpy.context.scene.objects:
    if ob.type=='MESH':
        ob.data.update()
print('KOREAN KIT',len([o for o in bpy.data.objects if o.type=='EMPTY']),'assets',len(bpy.data.objects),'objects')
bpy.ops.wm.save_as_mainfile(filepath=args[1])
bpy.ops.export_scene.gltf(filepath=args[0],export_format='GLB',export_apply=True,export_yup=True)
