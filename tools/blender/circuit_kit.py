"""Bounded circuit kit, original geometry; Blender 5.3, metres.

Run: /Applications/Blender.app/Contents/MacOS/Blender -b --factory-startup \
     -P tools/blender/circuit_kit.py

All six asset pivots are ground-centred at the origin. Helpers use glTF axes
(X across, Y up, -Z front) and convert to Blender on mesh creation. Nothing is
laid out into a world. Materials, bevels, seams and variation are exportable
geometry/PBR values; no textures, external resources or shader-only effects.
"""
import bpy
import math
import json
import struct
from pathlib import Path
from mathutils import Vector

BASE = Path(__file__).resolve().parents[2]
GLB = BASE / 'src/public/models/circuit/track-kit.glb'
BLEND = BASE / 'tools/blender/circuit-kit.blend'
REPORT = BASE / 'docs/qa/circuit-kit-validation.json'
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.preferences.filepaths.save_version = 0
bpy.context.scene.unit_settings.system = 'METRIC'
bpy.context.scene.unit_settings.scale_length = 1.0
M = {}


def material(key, color, roughness=.65, metallic=0, emission=0):
    m = bpy.data.materials.new('MAT_' + key)
    m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = roughness
    p.inputs['Metallic'].default_value = metallic
    if emission:
        p.inputs['Emission Color'].default_value = (*color, 1)
        p.inputs['Emission Strength'].default_value = emission
    M[key] = m


material('Concrete', (.43, .445, .44), .88)
material('ConcretePale', (.50, .51, .49), .87)
material('ConcreteWeathered', (.375, .395, .39), .94)
material('ConcreteEdge', (.56, .565, .54), .80)
material('Steel', (.115, .14, .155), .38, .78)
material('Galvanized', (.48, .53, .55), .35, .82)
material('RoofSilver', (.63, .67, .69), .32, .84)
material('Mullion', (.028, .039, .045), .34, .62)
material('GlassBlue', (.075, .175, .235), .16, .33)
material('GlassBlueAlt', (.10, .205, .26), .19, .30)
material('Shutter', (.45, .49, .51), .43, .68)
material('Interior', (.045, .052, .055), .87)
material('SeatBlue', (.045, .12, .19), .47)
material('SeatGray', (.37, .42, .44), .50)
material('Rubber', (.017, .020, .022), .86)
material('RubberSidewall', (.027, .030, .031), .77)
material('WhiteSign', (.89, .90, .87), .43)
material('LensRed', (.30, .008, .006), .23, .15, .12)
material('Light', (.80, .85, .85), .22, .15, .35)


def native(v):
    return (v[0], -v[2], v[1])


project = bpy.data.collections.new('COL_CircuitKit')
bpy.context.scene.collection.children.link(project)
root = bpy.data.objects.new('circuit-kit', None)
project.objects.link(root)
root['units'] = 'metres'
root['front'] = '-Z in glTF; +Y in Blender'
root['layout'] = 'Independent modules, all ground pivots at origin; intentionally overlapping.'
groups = {}
collections = {}


def group(name):
    col = bpy.data.collections.new('COL_' + name)
    project.children.link(col)
    ob = bpy.data.objects.new(name, None)
    col.objects.link(ob)
    ob.parent = root
    ob['asset_pivot_description'] = 'ground centre, local origin'
    ob['front'] = '-Z'
    ob['collision'] = 'visual mesh; use compound static collider in host'
    groups[name] = ob
    collections[name] = col
    return ob


class Mesh:
    def __init__(self):
        self.v, self.f, self.mi, self.smooth = [], [], [], []
        self.mats = []

    def add(self, verts, faces, mat, smooth=False):
        off = len(self.v)
        self.v.extend(tuple(v) for v in verts)
        if mat not in self.mats:
            self.mats.append(mat)
        idx = self.mats.index(mat)
        for f in faces:
            self.f.append(tuple(off + i for i in f))
            self.mi.append(idx)
            self.smooth.append(smooth)

    def box(self, c, d, mat, bevel=0, basis=None):
        h = [n / 2 for n in d]
        verts, faces = [], []
        lookup = {}

        def face(points, normal):
            a, b, c0 = map(Vector, points[:3])
            if (b - a).cross(c0 - a).dot(Vector(normal)) < 0:
                points = list(reversed(points))
            inds = []
            for p in points:
                p = tuple(p)
                if p not in lookup:
                    lookup[p] = len(verts)
                    verts.append(p)
                inds.append(lookup[p])
            faces.append(inds)

        r = min(bevel, min(h) * .45)
        for a in range(3):
            b, k = [i for i in range(3) if i != a]
            for s in (-1, 1):
                pts = []
                for sb, sk in ((-1, -1), (1, -1), (1, 1), (-1, 1)):
                    p = [0, 0, 0]
                    p[a], p[b], p[k] = s*h[a], sb*(h[b]-r), sk*(h[k]-r)
                    pts.append(p)
                n = [0, 0, 0]; n[a] = s
                face(pts, n)
        if r:
            for a, b in ((0, 1), (0, 2), (1, 2)):
                k = 3 - a - b
                for sa in (-1, 1):
                    for sb in (-1, 1):
                        pts = []
                        for edge, sk in ((0, -1), (0, 1), (1, 1), (1, -1)):
                            p = [0, 0, 0]
                            p[a] = sa*(h[a] if edge == 0 else h[a]-r)
                            p[b] = sb*(h[b]-r if edge == 0 else h[b])
                            p[k] = sk*(h[k]-r)
                            pts.append(p)
                        n = [0, 0, 0]; n[a], n[b] = sa, sb
                        face(pts, n)
            for sx in (-1, 1):
                for sy in (-1, 1):
                    for sz in (-1, 1):
                        signs = (sx, sy, sz)
                        pts = [[signs[k]*(h[k] if k == a else h[k]-r)
                                for k in range(3)] for a in range(3)]
                        face(pts, signs)
        out = []
        for p in verts:
            q = Vector(p)
            if basis:
                q = sum((Vector(basis[i])*q[i] for i in range(3)), Vector())
            out.append(q + Vector(c))
        self.add(out, faces, mat)

    def beam(self, a, b, width, mat, depth=None):
        a, b = Vector(a), Vector(b)
        axis = (b-a).normalized()
        ref = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
        x = axis.cross(ref).normalized()
        z = x.cross(axis).normalized()
        self.box((a+b)/2, (width, (b-a).length, depth or width), mat,
                 basis=(x, axis, z))

    def tube(self, a, b, radius, mat, n=10):
        a, b = Vector(a), Vector(b)
        axis = (b-a).normalized()
        ref = Vector((0, 0, 1)) if abs(axis.z) < .9 else Vector((1, 0, 0))
        u = axis.cross(ref).normalized()
        v = axis.cross(u).normalized()
        verts = [p + radius*(u*math.cos(i*math.tau/n)+v*math.sin(i*math.tau/n))
                 for p in (a, b) for i in range(n)]
        self.add(verts, [(i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n)], mat, True)
        # Cap vertices shared with side faces, preserving closed topology.
        off = len(self.v)-len(verts)
        mid = self.mats.index(mat)
        for f in (tuple(reversed(range(n))), tuple(range(n, n*2))):
            self.f.append(tuple(off+i for i in f)); self.mi.append(mid); self.smooth.append(False)

    def lathe(self, profile, mat, segments=36):
        verts = [(r*math.cos(i*math.tau/segments), y, r*math.sin(i*math.tau/segments))
                 for r, y in profile for i in range(segments)]
        faces = []
        for j in range(len(profile)):
            k = (j+1) % len(profile)
            for i in range(segments):
                n = (i+1) % segments
                faces.append((j*segments+i, k*segments+i, k*segments+n, j*segments+n))
        self.add(verts, faces, mat, True)

    def roof(self, width, depth, y, slope=0, pitch=.40, ridge=.035):
        count = math.ceil(width/pitch)
        pitch = width/count
        top = []
        for i in range(count):
            x = -width/2 + i*pitch
            top.extend(((x, y), (x+pitch*.72, y),
                        (x+pitch*.80, y+ridge), (x+pitch*.92, y+ridge)))
        top.append((width/2, y))
        profile = top + [(width/2, y-.065), (-width/2, y-.065)]
        n = len(profile)
        verts = [(x, yy+slope*z, z) for z in (-depth/2, depth/2) for x, yy in profile]
        faces = [(i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n)]
        faces.extend((tuple(reversed(range(n))), tuple(range(n, n*2))))
        # Profile order is clockwise viewed from +Z; reverse the sweep.
        self.add(verts, [tuple(reversed(f)) for f in faces], 'RoofSilver')

    def finish(self, name, parent, location=(0, 0, 0)):
        mesh = bpy.data.meshes.new('SM_' + name)
        mesh.from_pydata([native(v) for v in self.v], [], self.f)
        for key in self.mats:
            mesh.materials.append(M[key])
        mesh.update()
        for p, idx, smooth in zip(mesh.polygons, self.mi, self.smooth):
            p.material_index, p.use_smooth = idx, smooth
        uv = mesh.uv_layers.new(name='UV_Metres_2m')
        for p in mesh.polygons:
            axis = max(range(3), key=lambda k: abs(p.normal[k]))
            axes = [k for k in range(3) if k != axis]
            for li in p.loop_indices:
                co = mesh.vertices[mesh.loops[li].vertex_index].co
                uv.data[li].uv = (co[axes[0]]*.5, co[axes[1]]*.5)
        if mesh.validate(clean_customdata=False):
            raise RuntimeError('Invalid mesh: '+name)
        ob = bpy.data.objects.new('SM_' + name, mesh)
        collections[parent.name].objects.link(ob)
        ob.parent = parent
        ob.location = native(location)
        return ob


def linked(source, name, parent, location):
    ob = bpy.data.objects.new('SM_'+name, source.data)
    collections[parent.name].objects.link(ob)
    ob.parent, ob.location = parent, native(location)
    return ob


# PIT: ten 6 m structural bays, front at -7.5 Z, parapet top at 9 m.
pit = group('pit_building')
pit['garage_bays'] = 10
pit['garage_front'] = '-Z'
s = Mesh()
s.box((0, .14, 0), (60, .28, 15), 'ConcreteWeathered', .035)
for i in range(10):
    x = -27+6*i
    s.box((x, 4.52, 0), (5.98, .30, 14.7), 'ConcreteEdge', .025)
    s.box((x, 6.55, 7.32), (5.96, 3.68, .30),
          ('Concrete', 'ConcretePale', 'ConcreteWeathered')[i % 3], .018)
    s.box((x, 4.92, -7.23), (5.97, .48, .44), 'Concrete', .015)
    s.box((x, 8.12, -7.22), (5.98, .38, .48), 'ConcreteEdge', .02)
    s.box((x, 2.12, 4.6), (5.64, 3.68, .16), 'Interior')
    s.box((x, .30, -4.7), (5.62, .04, 4.7), 'ConcreteWeathered')
    for j in range(4):
        xx = x-2.25+j*1.5
        s.box((xx, 6.49, -7.30), (1.415, 2.68, .065),
              'GlassBlueAlt' if (i+j) % 5 == 0 else 'GlassBlue', .008)
    for j in range(5):
        s.box((x-2.97+j*1.485, 6.49, -7.36), (.055, 2.8, .095), 'Mullion')
    s.box((x, 6.65, -7.37), (5.96, .045, .10), 'Mullion')
    s.box((x, 5.11, -7.38), (5.96, .065, .12), 'Mullion')
for x in (-29.82, -24, -18, -12, -6, 0, 6, 12, 18, 24, 29.82):
    s.box((x, 2.28, -7.24), (.36, 4.0, .52), 'ConcretePale', .022)
for x in (-29.85, 29.85):
    s.box((x, 4.36, .12), (.30, 8.16, 14.72), 'Concrete', .022)
    for j in range(9):
        s.box((x, 6.25+j*.155, -2.0), (.33, .055, 6.6), 'Galvanized')
for z in (-7.35, 7.35):
    s.box((0, 8.68, z), (60, .60, .30), 'Concrete', .025)
    s.box((0, 8.97, z), (60, .06, .30), 'Galvanized', .008)
for x in (-29.85, 29.85):
    s.box((x, 8.68, 0), (.30, .60, 14.4), 'Concrete', .02)
    s.box((x, 8.97, 0), (.30, .06, 14.4), 'Galvanized', .008)
for x in (-29.45, 29.45):
    s.tube((x, .3, 7.05), (x, 8.5, 7.05), .06, 'Galvanized')
s.finish('Pit_ConcreteCurtainWallAndParapet', pit)
r = Mesh(); r.roof(59.35, 14.35, 8.38); r.finish('Pit_CorrugatedRoof', pit)
for i in range(10):
    x = -27+6*i
    d = Mesh()
    bottom = 2.55 if i in (2, 7) else .30
    d.box((0, 2.2, -7.10), (5.63, 3.84, .09), 'Interior') if bottom == .30 else None
    for j in range(math.floor((4.14-bottom)/.205)):
        yy = bottom+.101+j*.205
        d.box((0, yy, -7.145), (5.56, .196, .075), 'Shutter')
        d.box((0, yy-.084, -7.19), (5.54, .014, .025), 'Galvanized')
    for xx in (-2.82, 2.82):
        d.box((xx, 2.2, -7.17), (.075, 3.86, .14), 'Mullion')
    d.box((0, 4.15, -7.22), (5.64, .16, .26), 'Mullion', .02)
    d.box((0, bottom+.07, -7.23), (5.54, .045, .06), 'Rubber')
    if bottom == .30:
        for xx in (-1.8, -.6, .6, 1.8):
            d.box((xx, 2.93, -7.197), (1.0, .24, .018), 'GlassBlue')
        for xx in (-1.5, 1.5):
            d.box((xx, .95, -7.23), (.32, .055, .055), 'Mullion', .01)
    d.box((0, 4.0, -6.85), (2.8, .05, .13), 'Light')
    d.finish('Pit_Garage_%02d' % (i+1), pit, (x, 0, 0))
ac = Mesh()
ac.box((0, .12, 0), (2.8, .24, 1.8), 'Steel', .025)
ac.box((0, .50, 0), (2.55, .64, 1.6), 'Shutter', .035)
for x in (-.65, .65):
    ac.tube((x, .81, 0), (x, .84, 0), .48, 'Mullion', 24)
    for z in (-.32, -.16, 0, .16, .32):
        ac.box((x, .852, z), (.72, .016, .025), 'Galvanized')
for i in range(7):
    ac.box((0, .25+i*.075, -.815), (2.35, .025, .035), 'Mullion')
acob = ac.finish('Pit_AC_01', pit, (-18, 8.43, 2.4))
linked(acob, 'Pit_AC_02', pit, (0, 8.43, 2.4))
linked(acob, 'Pit_AC_03', pit, (18, 8.43, 2.4))
# AC units are recessed into the roof service well; maximum parapet remains 9 m.
for ob in (acob, bpy.data.objects['SM_Pit_AC_02'], bpy.data.objects['SM_Pit_AC_03']):
    ob.location.z -= .34

# GRANDSTAND: repeated formed seat rows, structural rakers, circulation aisles.
grand = group('grandstand')
grand['seat_rows'] = 14
grand['seats_per_row'] = 80
s = Mesh()
for i in range(14):
    z, y = -7.45+i*.94, 1.22+i*.43
    s.box((0, y-.09, z), (64.2, .18, .94),
          'ConcretePale' if i % 4 == 0 else 'Concrete', .012)
    s.box((0, y-.26, z-.435), (64.2, .34, .07), 'ConcreteWeathered')
    for x in (-23.25, -15.5, -7.75, 0, 7.75, 15.5, 23.25):
        s.box((x, y-.215, z-.235), (1.35, .12, .46), 'ConcreteEdge')
        s.box((x, y+.012, z-.45), (1.35, .025, .04), 'WhiteSign')
s.box((0, 7.00, 7.25), (64.2, .20, 2.8), 'ConcretePale', .025)
s.box((0, 6.72, 8.65), (64.3, .72, .24), 'ConcreteWeathered', .02)
for x in (-31, -23.25, -15.5, -7.75, 0, 7.75, 15.5, 23.25, 31):
    for z in (-7.2, 6.7):
        s.box((x, .16, z), (1.4, .32, 1.4), 'ConcreteWeathered', .035)
    s.beam((x, .38, -7.6), (x, 6.87, 5.8), .30, 'Steel', .45)
    s.beam((x, .32, 6.7), (x, 11.35, 6.7), .30, 'Steel', .38)
    s.beam((x, 4.0, 6.7), (x, 6.4, 3.6), .15, 'Steel')
    # Tapered cantilever canopy truss, open at the front for sight lines.
    s.beam((x, 10.77, -8.75), (x, 11.65, 8.75), .16, 'Steel')
    s.beam((x, 10.50, -8.75), (x, 10.50, 8.75), .13, 'Steel')
    for j in range(7):
        a, b = -8.75+j*2.5, -8.75+(j+1)*2.5
        s.beam((x, 10.50, a), (x, 10.77+(b+8.75)*.0503, b), .075, 'Steel')
        s.beam((x, 10.50, b), (x, 10.77+(b+8.75)*.0503, b), .075, 'Steel')
for z in (-8.5, -5.0, -1.5, 2.0, 5.5, 8.5):
    s.beam((-32.2, 10.95+(z+9)*.05, z), (32.2, 10.95+(z+9)*.05, z), .12, 'Galvanized')
for x in (-27.125, -11.625, 3.875, 19.375):
    s.beam((x-3.8, .5, 6.7), (x+3.8, 7, 6.7), .08, 'Steel')
    s.beam((x+3.8, .5, 6.7), (x-3.8, 7, 6.7), .08, 'Steel')
s.finish('Grandstand_TerracesAndSteelStructure', grand)
r = Mesh(); r.roof(65, 18, 11.515, .05, .42, .035)
r.finish('Grandstand_CorrugatedCanopy', grand)
seats = Mesh()
profile = [(-.245, .10), (-.22, .025), (.18, .025), (.29, .59),
           (.23, .63), (.14, .145), (-.19, .145)]
for block in range(8):
    centre = -27.125+block*7.75
    for j in range(10):
        x = centre+(j-4.5)*.54
        verts = [(x+side*(.225 if y < .4 else .21), y+.05, z)
                 for side in (-1, 1) for z, y in profile]
        n = len(profile)
        faces = [(i, (i+1)%n, (i+1)%n+n, i+n) for i in range(n)]
        faces += [tuple(reversed(range(n))), tuple(range(n, n*2))]
        # Profile runs counterclockwise in the Z/Y side plane.
        seats.add(verts, [tuple(reversed(f)) for f in faces],
                  'SeatGray' if block in (1, 4, 6) else 'SeatBlue')
    seats.box((centre, .07, .02), (5.5, .08, .10), 'Steel')
row = seats.finish('Grandstand_SeatRow_01', grand, (0, 1.22, -7.45))
for i in range(1, 14):
    linked(row, 'Grandstand_SeatRow_%02d' % (i+1), grand, (0, 1.22+i*.43, -7.45+i*.94))
rail = Mesh()
for x in (-31.9, 31.9):
    rail.tube((x, 2.27, -7.8), (x, 8.25, 5.8), .027, 'Galvanized', 8)
    rail.tube((x, 1.75, -7.8), (x, 7.73, 5.8), .021, 'Galvanized', 8)
    for i in range(0, 14, 2):
        z, y = -7.45+i*.94, 1.22+i*.43
        rail.tube((x, y, z), (x, y+1.05, z), .025, 'Galvanized', 8)
for y in (7.55, 8.12):
    rail.tube((-32, y, 8.72), (32, y, 8.72), .027, 'Galvanized', 8)
for x in range(-32, 33, 4):
    rail.tube((x, 7.1, 8.72), (x, 8.15, 8.72), .026, 'Galvanized', 8)
rail.finish('Grandstand_SafetyRails', grand)

# GANTRY: clear span between supports at +/-11 m, ten recessed start lenses.
gantry = group('timing_gantry')
gantry['support_centres_x_m'] = [-11, 11]
s = Mesh()
for x in (-11, 11):
    s.box((x, .15, 0), (1.6, .30, 3), 'ConcreteWeathered', .035)
    s.box((x, .34, 0), (.9, .08, 1.0), 'Galvanized', .015)
    for dx in (-.34, .34):
        for z in (-.37, .37):
            s.tube((x+dx, .38, z), (x+dx, .44, z), .045, 'Steel', 6)
    s.box((x, 3.50, 0), (.48, 6.32, .65), 'Steel', .018)
for y in (6.55, 7.82):
    for z in (-1.05, 1.05):
        s.beam((-11.9, y, z), (11.9, y, z), .18, 'Galvanized')
for i in range(11):
    x = -11.9+i*2.38
    for z in (-1.05, 1.05):
        s.beam((x, 6.55, z), (x, 7.82, z), .09, 'Steel')
        if i < 10:
            s.beam((x, 6.55, z), (x+2.38, 7.82, z), .085, 'Steel')
    s.beam((x, 7.82, -1.05), (x, 7.82, 1.05), .09, 'Steel')
s.box((0, 7.94, 0), (24, .12, 2.4), 'RoofSilver', .015)
s.box((0, 7.25, -1.18), (18.8, .82, .08), 'Mullion', .025)
for x in (-7.5, -3.5, 3.5, 7.5):
    s.box((x, 6.45, -.55), (.70, .18, .45), 'Mullion', .025)
    s.box((x, 6.35, -.55), (.59, .025, .34), 'Light', .008)
for x in (-1.2, -.6, 0, .6, 1.2):
    s.box((x, 6.12, -.98), (.46, .82, .45), 'Mullion', .025)
    for y in (5.91, 6.31):
        s.tube((x, y, -1.211), (x, y, -1.24), .154, 'Rubber', 24)
        s.tube((x, y, -1.245), (x, y, -1.27), .124, 'LensRed', 24)
        s.box((x, y+.15, -1.35), (.34, .035, .30), 'Mullion', .008)
for z in (-.38, .38):
    s.tube((11.36, .45, z), (11.36, 7.72, z), .026, 'Galvanized', 8)
for i in range(24):
    y = .58+i*.30
    s.tube((11.36, y, -.38), (11.36, y, .38), .022, 'Galvanized', 8)
s.finish('Gantry_SpanSupportsAndStartLights', gantry)

# MARSHAL: 3 m cabin on braced legs, side stair and rear landing.
marshal = group('marshal_post')
marshal['cabin_width_depth_m'] = [3, 3]
s = Mesh()
for x in (-1.28, 1.28):
    for z in (-1.28, 1.28):
        s.box((x, .12, z), (.48, .24, .48), 'ConcreteWeathered', .025)
        s.beam((x, .24, z), (x, 2.7, z), .13, 'Steel')
for x in (-1.28, 1.28):
    s.beam((x, .3, -1.28), (x, 2.6, 1.28), .065, 'Galvanized')
    s.beam((x, .3, 1.28), (x, 2.6, -1.28), .065, 'Galvanized')
for z in (-1.28, 1.28):
    s.beam((-1.28, .3, z), (1.28, 2.6, z), .065, 'Galvanized')
s.box((.46, 2.64, .25), (4.42, .16, 4.0), 'Galvanized', .02)
s.box((0, 3.18, 0), (3, .98, 3), 'ConcretePale', .025)
for z in (-1.48, 1.48):
    s.box((0, 4.39, z), (2.90, 1.40, .055), 'GlassBlue', .008)
    for x in (-1.45, 0, 1.45):
        s.box((x, 4.40, z*1.015), (.075, 1.48, .10), 'Mullion')
for x in (-1.48, 1.48):
    s.box((x, 4.39, 0), (.055, 1.4, 2.9), 'GlassBlueAlt', .008)
    for z in (-1.45, 0, 1.45):
        s.box((x*1.015, 4.40, z), (.10, 1.48, .075), 'Mullion')
for y in (3.68, 5.12):
    s.box((0, y, 0), (3.12, .10, 3.12), 'Mullion', .012)
s.box((.68, 3.76, 1.545), (.84, 2.08, .09), 'Mullion', .012)
s.box((.68, 4.18, 1.6), (.69, .94, .025), 'GlassBlue')
s.box((.97, 3.67, 1.64), (.035, .20, .04), 'Galvanized')
for i in range(14):
    z, y = -2.15+i*.28, (i+1)*.19
    s.box((2.18, y-.035, z), (1.0, .07, .30), 'Galvanized', .007)
    s.box((2.18, y+.004, z-.13), (.98, .014, .035), 'Steel')
for x in (1.72, 2.64):
    s.beam((x, .12, -2.31), (x, 2.55, 1.64), .10, 'Steel')
    s.tube((x, 1.06, -2.25), (x, 3.72, 1.76), .025, 'Galvanized', 8)
    for i in (0, 4, 8, 13):
        z, y = -2.15+i*.28, (i+1)*.19
        s.tube((x, y, z), (x, y+1.05, z), .022, 'Galvanized', 8)
for x in (-1.64, 1.50):
    s.tube((x, 2.72, 2.12), (x, 3.76, 2.12), .024, 'Galvanized', 8)
s.tube((-1.64, 3.76, 2.12), (1.5, 3.76, 2.12), .025, 'Galvanized', 8)
s.finish('Marshal_CabinBracingAndStair', marshal)
r = Mesh(); r.roof(3.4, 3.4, 5.31, .025, .28, .025)
r.finish('Marshal_CorrugatedRoof', marshal)

# TIRES: nine linked hollow tires, profile includes sidewall ribs and tread grooves.
tire = group('tire_stack')
t = Mesh()
profile = [(.215, -.127), (.225, -.15), (.285, -.15), (.295, -.144),
           (.31, -.15), (.35, -.142), (.386, -.113), (.4, -.078),
           (.4, -.047), (.388, -.039), (.4, -.031), (.4, .031),
           (.388, .039), (.4, .047), (.4, .078), (.386, .113),
           (.35, .142), (.31, .15), (.295, .144), (.285, .15),
           (.225, .15), (.215, .127)]
t.lathe(profile, 'Rubber', 32)
first = None
for col in range(3):
    for row in range(3):
        loc = (-.8+col*.8, .15+row*.30, .1 if col == 1 else -.1)
        if first is None:
            first = t.finish('Tire_01', tire, loc)
        else:
            linked(first, 'Tire_%02d' % (col*3+row+1), tire, loc)

# DISTANCE BOARD: blank white front, 1.3 m wide and exactly 2 m tall.
board = group('distance_board')
board['sign_face'] = 'blank white, faces -Z; parent applies distance graphics'
s = Mesh()
s.box((0, 1.30, 0), (1.30, 1.40, .065), 'Galvanized', .012)
s.box((0, 1.30, -.038), (1.25, 1.35, .012), 'WhiteSign', .005)
for x in (-.46, .46):
    s.box((x, .82, .06), (.055, 1.64, .055), 'Galvanized', .005)
    s.box((x, .035, .075), (.22, .07, .50), 'ConcreteWeathered', .012)
    s.beam((x, .12, .27), (x, .72, .07), .025, 'Galvanized')
    for y in (.79, 1.80):
        s.tube((x, y, -.048), (x, y, -.056), .018, 'Galvanized', 8)
s.finish('DistanceBoard_BlankPanelAndSupports', board)

# Validate evaluated instance totals, export only the six modules and parent.
mesh_objects = [o for o in root.children_recursive if o.type == 'MESH']
for ob in mesh_objects:
    ob.data.calc_loop_triangles()
triangles = sum(len(o.data.loop_triangles) for o in mesh_objects)
if triangles > 100000:
    raise RuntimeError('Triangle budget exceeded: %d' % triangles)


def bounds(obs):
    points = []
    for ob in obs:
        for corner in ob.bound_box:
            p = ob.matrix_world @ Vector(corner)
            points.append((p.x, p.z, -p.y))
    lo = [min(p[k] for p in points) for k in range(3)]
    hi = [max(p[k] for p in points) for k in range(3)]
    return {'min': [round(x, 5) for x in lo], 'max': [round(x, 5) for x in hi],
            'size': [round(hi[k]-lo[k], 5) for k in range(3)]}


bpy.context.view_layer.update()
for ob in bpy.context.scene.objects:
    ob.select_set(ob == root or ob in root.children_recursive)
bpy.context.view_layer.objects.active = root
GLB.parent.mkdir(parents=True, exist_ok=True)
REPORT.parent.mkdir(parents=True, exist_ok=True)
bpy.ops.export_scene.gltf(filepath=str(GLB), export_format='GLB',
                          use_selection=True, export_yup=True,
                          export_apply=True, export_extras=True,
                          export_materials='EXPORT', export_cameras=False,
                          export_lights=False, export_animations=False)

# Blender opens on the pit only; each other asset has its own review view layer.
main_layer = bpy.context.scene.view_layers[0]
main_layer.name = 'VIEW_pit_building'
for name in groups:
    layer = main_layer if name == 'pit_building' else bpy.context.scene.view_layers.new('VIEW_'+name)
    col_layer = layer.layer_collection.children[project.name]
    for child in col_layer.children:
        child.exclude = child.name != 'COL_'+name
for screen in bpy.data.screens:
    for area in screen.areas:
        if area.type == 'VIEW_3D':
            space = area.spaces.active
            space.shading.type = 'MATERIAL'
            space.region_3d.view_distance = 85
            space.region_3d.view_location = (0, 0, 4)
bpy.ops.wm.save_as_mainfile(filepath=str(BLEND), compress=True)

raw = GLB.read_bytes()
magic, version, length = struct.unpack_from('<III', raw)
json_length, chunk_type = struct.unpack_from('<II', raw, 12)
gltf = json.loads(raw[20:20+json_length])
assert magic == 0x46546C67 and version == 2 and length == len(raw)
names = {n.get('name') for n in gltf['nodes']}
assert set(groups) <= names
assert not gltf.get('images') and not gltf.get('textures')
assert GLB.stat().st_size < 10000000
assert GLB.stat().st_size + BLEND.stat().st_size <= 25000000
report = {
    'status': 'passed', 'generator': 'tools/blender/circuit_kit.py',
    'blender_version': bpy.app.version_string,
    'units': 'metres', 'axes': {'up': '+Y', 'front': '-Z', 'width': 'X'},
    'layout': 'Six unassembled groups sharing ground-centred origin under circuit-kit',
    'root': 'circuit-kit', 'triangles': triangles, 'triangle_budget': 100000,
    'mesh_objects': len(mesh_objects),
    'unique_meshes': len({o.data.name for o in mesh_objects}),
    'glb_bytes': GLB.stat().st_size, 'blend_bytes': BLEND.stat().st_size,
    'combined_bytes': GLB.stat().st_size+BLEND.stat().st_size,
    'limits': {'glb_bytes_exclusive': 10000000, 'combined_bytes_inclusive': 25000000},
    'embedded_images': 0, 'textures': 0, 'backup_files_enabled': False,
    'uv': 'UV_Metres_2m, box projected; one UV unit per two metres',
    'materials': [{ 'name': m.name, 'base_color': list(m.diffuse_color),
                    'roughness': m.node_tree.nodes.get('Principled BSDF').inputs['Roughness'].default_value,
                    'metallic': m.node_tree.nodes.get('Principled BSDF').inputs['Metallic'].default_value}
                   for m in M.values() if m.users],
    'groups': {},
    'checks': {'six_required_groups': True, 'glb_header_valid': True,
               'no_embedded_textures': True, 'triangles_with_instances_under_budget': True,
               'glb_under_10MB': True, 'combined_under_25MB': True,
               'material_variation_exported': 'Concrete / ConcretePale / ConcreteWeathered / ConcreteEdge',
               'no_render_generated': True},
    'notes': ['Glass uses opaque reflective blue PBR for reliable host rendering without transmission sorting.',
              'Triangle total counts every linked instance, not only unique buffer geometry.',
              'Construction seams, bevels, roof corrugation, tire grooves are actual geometry.',
              'Shared seat rows, tires and AC units retain linked mesh data.',
              'Parent must extract/clone named groups before placing; their bounds overlap intentionally.']
}
for name, parent in groups.items():
    obs = [o for o in parent.children_recursive if o.type == 'MESH']
    report['groups'][name] = {
        'bounds_m': bounds(obs), 'origin_m': [0, 0, 0],
        'triangles': sum(len(o.data.loop_triangles) for o in obs),
        'mesh_objects': len(obs), 'unique_meshes': len({o.data.name for o in obs}),
        'materials': sorted({m.name for o in obs for m in o.data.materials}),
    }
REPORT.write_text(json.dumps(report, indent=2)+'\n')
print('CIRCUIT_KIT_COMPLETE '+json.dumps({
    'triangles': triangles, 'glb_bytes': report['glb_bytes'],
    'blend_bytes': report['blend_bytes'],
    'bounds_m': {k: v['bounds_m']['size'] for k, v in report['groups'].items()}}))
