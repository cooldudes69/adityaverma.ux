"""Glossy vinyl-toy unicorn, modelled and rendered in Blender.

  Preview (a few angles in one image):
    Blender -b -P unicorn.py -- preview OUT.png [deg:pose:phase ...]
  Sprite sheet for the site (writes the PNG and prints the SHEET numbers):
    Blender -b -P unicorn.py -- sheet OUT.png

Axes: the toy faces +x, its left side is +y, up is +z, the ground is z = 0.
Yaw as the site uses it: 0 faces right on screen, +90 faces the camera, -90 shows its back.
"""
import bpy, bmesh, math, sys, json
import numpy as np
from mathutils import Vector, Matrix, Euler
from mathutils.bvhtree import BVHTree
from bpy_extras.object_utils import world_to_camera_view

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else ['preview', '/tmp/u.png']
CELL = int(__import__('os').environ.get('CELL', 288))

def hexc(h, a=1.0):
    h = h.lstrip('#'); c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    c = [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c]   # sRGB -> linear
    return (*c, a)

COL = dict(body='#fff8f4', pink='#ff6fb8', soft='#ffa6d6', lilac='#b88cff', yellow='#ffd768', blue='#94b6ff',
           hoof='#ff78ae', gold='#ffc247', earin='#ffb3cc', ink='#2b1d2c', blush='#ff9fc0', heart='#ff5fae', nose='#ff8fb8')

# ---------------------------------------------------------------- scene
def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'BLENDER_EEVEE_NEXT' if 'BLENDER_EEVEE_NEXT' in [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties['engine'].enum_items] else 'BLENDER_EEVEE'
    sc.render.film_transparent = True
    sc.render.resolution_x = sc.render.resolution_y = CELL
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'; sc.render.image_settings.color_mode = 'RGBA'
    try: sc.eevee.taa_render_samples = 64
    except Exception: pass
    for k in ('use_shadows', 'use_raytracing'):
        try: setattr(sc.eevee, k, True)
        except Exception: pass
    try: sc.eevee.use_gtao = True
    except Exception: pass
    sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0.35
    w = bpy.data.worlds.new('w'); sc.world = w; w.use_nodes = True
    bg = w.node_tree.nodes['Background']; bg.inputs[0].default_value = hexc('#f4eef0'); bg.inputs[1].default_value = 0.35
    return sc

def mat(name, color, rough=0.32, coat=1.0, metal=0.0, sss=0.0, emit=0.0):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = hexc(color)
    b.inputs['Roughness'].default_value = rough
    b.inputs['Metallic'].default_value = metal
    for k, v in (('Coat Weight', coat), ('Coat Roughness', 0.12), ('Subsurface Weight', sss), ('Subsurface Radius', (0.4, 0.25, 0.25)), ('Subsurface Scale', 0.05)):
        if k in b.inputs: b.inputs[k].default_value = v
    if emit and 'Emission Strength' in b.inputs:
        b.inputs['Emission Color'].default_value = hexc(color); b.inputs['Emission Strength'].default_value = emit
    return m

def link(o, parent=None):
    bpy.context.scene.collection.objects.link(o)
    if parent: o.parent = parent
    return o

def empty(name, loc=(0, 0, 0), parent=None):
    e = bpy.data.objects.new(name, None); e.location = loc; return link(e, parent)

def shade_smooth(o):
    for p in o.data.polygons: p.use_smooth = True

# ---------------------------------------------------------------- body: metaballs -> mesh
def metabody(M):
    mb = bpy.data.metaballs.new('bodyMB'); mb.resolution = 0.02; mb.render_resolution = 0.012; mb.threshold = 0.6
    o = bpy.data.objects.new('bodyMB', mb); link(o)
    def ell(c, r, stiff=2.0, rot=None):
        e = mb.elements.new(type='ELLIPSOID'); e.co = c; e.radius = 1.0; e.stiffness = stiff
        e.size_x, e.size_y, e.size_z = [v * 1.22 for v in r]
        if rot: e.rotation = Euler(rot).to_quaternion()
        return e
    ell((0.0, 0, 0.66), (0.46, 0.33, 0.33))            # barrel
    ell((0.22, 0, 0.70), (0.30, 0.31, 0.32))           # chest
    ell((-0.24, 0, 0.70), (0.30, 0.32, 0.32))          # rump
    ell((0.31, 0, 1.03), (0.20, 0.20, 0.30), rot=(0, 0.45, 0))   # neck
    ell((0.42, 0, 1.47), (0.41, 0.41, 0.39))           # cranium
    ell((0.54, 0, 1.32), (0.26, 0.35, 0.22))           # cheeks
    ell((0.66, 0, 1.30), (0.21, 0.27, 0.19))           # snout
    for (x, y) in ((0.24, 0.16), (0.24, -0.16), (-0.25, 0.16), (-0.25, -0.16)):
        ell((x, y, 0.48), (0.15, 0.15, 0.16))          # tops of the legs blend into the body
    bpy.context.view_layer.update()
    dg = bpy.context.evaluated_depsgraph_get()
    me = bpy.data.meshes.new_from_object(o.evaluated_get(dg))
    body = bpy.data.objects.new('body', me); link(body)
    bpy.data.objects.remove(o)
    shade_smooth(body)
    body.data.materials.append(M['body'])
    mod = body.modifiers.new('sm', 'SMOOTH'); mod.factor = 0.6; mod.iterations = 6
    return body

# ---------------------------------------------------------------- locks (curves)
def lock(name, pts, r, mat_, parent, flat=0.62, res=24):
    """pts: list of (x,y,z); r: list of radii (same length) or (r0, r1)."""
    cu = bpy.data.curves.new(name, 'CURVE'); cu.dimensions = '3D'; cu.resolution_u = res
    cu.bevel_mode = 'ROUND'; cu.bevel_depth = 1.0; cu.bevel_resolution = 6; cu.use_fill_caps = True
    sp = cu.splines.new('BEZIER'); sp.bezier_points.add(len(pts) - 1)
    if len(r) == 2 and len(pts) != 2:
        r0, r1 = r; n = len(pts) - 1
        r = [(r0 + (r1 - r0) * (i / n)) * (1 + 0.35 * math.sin(math.pi * i / n)) for i in range(len(pts))]
        r[-1] = r[-1] * 0.45
    for bp, p, rr in zip(sp.bezier_points, pts, r):
        bp.co = p; bp.radius = rr; bp.handle_left_type = bp.handle_right_type = 'AUTO'
    o = bpy.data.objects.new(name, cu); o.data.materials.append(mat_)
    link(o, parent)
    o.scale = (1, 1, 1)
    # flatten the cross-section a little so the locks read as sculpted ribbons, not noodles
    cu.bevel_mode = 'OBJECT'; cu.bevel_object = PROFILE[0] if PROFILE else None
    if not PROFILE: cu.bevel_mode = 'ROUND'
    return o

PROFILE = []
def make_profile(flat=0.6):
    bpy.ops.curve.primitive_bezier_circle_add(radius=1.0)
    c = bpy.context.active_object; c.name = 'lockProfile'; c.scale = (1.0, flat, 1)
    bpy.ops.object.transform_apply(scale=True); c.hide_render = True; c.hide_viewport = True
    PROFILE.append(c)

# ---------------------------------------------------------------- placing details on the surface
class Surface:
    def __init__(self, obj):
        dg = bpy.context.evaluated_depsgraph_get(); ev = obj.evaluated_get(dg)
        me = ev.to_mesh(); bm = bmesh.new(); bm.from_mesh(me); bm.transform(obj.matrix_world)
        self.bvh = BVHTree.FromBMesh(bm); bm.free(); ev.to_mesh_clear()
    def hit(self, origin, direction):
        d = Vector(direction).normalized(); o = Vector(origin) + d * 3
        loc, n, i, dist = self.bvh.ray_cast(o, -d)
        return loc, n
    def snap(self, p):
        loc, n, i, d = self.bvh.find_nearest(Vector(p)); return loc, n

def orient(obj, loc, n, lift=0.0, up=Vector((0, 0, 1))):
    z = n.normalized(); x = up.cross(z).normalized(); y = z.cross(x)
    obj.matrix_world = Matrix.Translation(loc + z * lift) @ Matrix((x, y, z)).transposed().to_4x4()

def arc_on(surf, centre, n, s, width, height, mat_, parent, r=0.012, lash=False):
    """a curved line drawn on the surface around 'centre'; height>0 bows upward (a closed happy eye), <0 a smile."""
    t = Vector((1, 0, 0)); t = (t - n * t.dot(n)).normalized(); b = n.cross(t) * s; b.normalize()
    if b.z < 0: b = -b
    pts = []
    for i in range(13):
        u = i / 12 * 2 - 1
        loc, nn = surf.snap(centre + t * (u * width) + b * (height * (1 - u * u)))
        pts.append(tuple(loc + nn * 0.006))
    lock('arc', pts, [r] * len(pts), mat_, parent)
    if lash:   # three lashes flicking up and back at the outer (rear) end
        for k in range(3):
            base = Vector(pts[1 + k]); d = (b * 0.7 - t * (0.55 + 0.2 * k)).normalized()
            lock('lash', [tuple(base), tuple(base + d * 0.035 + n * 0.004), tuple(base + d * 0.06 + n * 0.01)], [0.009, 0.006, 0.003], mat_, parent)

# ---------------------------------------------------------------- the toy
def build():
    M = dict(body=mat('body', COL['body'], rough=0.38, coat=0.7, sss=0.15),
             gold=mat('gold', COL['gold'], rough=0.22, coat=0.4, metal=1.0),
             hoof=mat('hoof', COL['hoof'], rough=0.3), earin=mat('earin', COL['earin'], rough=0.45, coat=0.3),
             ink=mat('ink', COL['ink'], rough=0.4, coat=0.0), heart=mat('heart', COL['heart'], rough=0.25),
             nose=mat('nose', COL['nose'], rough=0.35), blush=mat('blush', COL['blush'], rough=0.7, coat=0.0))
    for k in ('pink', 'soft', 'lilac', 'yellow', 'blue'): M[k] = mat(k, COL[k], rough=0.22, coat=1.0, sss=0.1)
    make_profile(0.5)

    root = empty('root')                         # yaw + hop
    body = empty('bodyPivot', (0, 0, 0.7), root)   # pitch about the middle of the body
    def child(o):                                  # parent keeping world position (pivot has no rotation yet)
        o.parent = body; o.matrix_parent_inverse = body.matrix_world.inverted(); return o
    bpy.context.view_layer.update()

    b = metabody(M); child(b)
    surf = Surface(b)

    # legs: pivot at the hip, the hoof bottom on the ground when the leg hangs straight
    legs = {}
    for k, x, y in (('F1', 0.24, 0.16), ('F2', 0.24, -0.16), ('B1', -0.25, 0.16), ('B2', -0.25, -0.16)):
        piv = empty('hip' + k, (x, y, 0.56)); child(piv); legs[k] = piv
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.13, depth=0.46, location=(x, y, 0.33))
        lg = bpy.context.active_object; shade_smooth(lg); lg.data.materials.append(M['body'])
        bv = lg.modifiers.new('b', 'BEVEL'); bv.width = 0.03; bv.segments = 4
        lg.parent = piv; lg.matrix_parent_inverse = piv.matrix_world.inverted()
        bpy.ops.mesh.primitive_cylinder_add(vertices=48, radius=0.142, depth=0.12, location=(x, y, 0.06))
        hf = bpy.context.active_object; shade_smooth(hf); hf.data.materials.append(M['hoof'])
        bv = hf.modifiers.new('b', 'BEVEL'); bv.width = 0.03; bv.segments = 5
        hf.parent = piv; hf.matrix_parent_inverse = piv.matrix_world.inverted()
        bpy.ops.mesh.primitive_torus_add(major_radius=0.141, minor_radius=0.011, major_segments=64, minor_segments=10, location=(x, y, 0.122))
        bd = bpy.context.active_object; shade_smooth(bd); bd.data.materials.append(M['gold'])
        bd.parent = piv; bd.matrix_parent_inverse = piv.matrix_world.inverted()

    head = empty('headPivot', (0.30, 0, 1.12)); child(head)
    def hchild(o): o.parent = head; o.matrix_parent_inverse = head.matrix_world.inverted(); return o
    bpy.context.view_layer.update()

    # ears
    for s in (1, -1):
        bpy.ops.mesh.primitive_uv_sphere_add(segments=48, ring_count=24, radius=1, location=(0.30, 0.23 * s, 1.93))
        e = bpy.context.active_object; e.scale = (0.1, 0.075, 0.19); e.rotation_euler = (0.3 * -s, -0.1, 0)
        shade_smooth(e); e.data.materials.append(M['body']); hchild(e)
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1, location=(0.35, 0.232 * s, 1.94))
        i = bpy.context.active_object; i.scale = (0.045, 0.05, 0.13); i.rotation_euler = (0.3 * -s, -0.1, 0)
        shade_smooth(i); i.data.materials.append(M['earin']); hchild(i)

    # horn: a cone with a raised spiral ridge
    bpy.ops.mesh.primitive_cone_add(vertices=64, radius1=0.11, radius2=0.006, depth=0.46, location=(0, 0, 0))
    h = bpy.context.active_object; me = h.data
    bpy.ops.object.mode_set(mode='EDIT'); bpy.ops.mesh.subdivide(number_cuts=40); bpy.ops.object.mode_set(mode='OBJECT')
    for v in me.vertices:
        x, y, z = v.co; t = (z + 0.23) / 0.46; r = math.hypot(x, y)
        if r < 1e-4: continue
        a = math.atan2(y, x); ridge = 1 + 0.18 * (0.5 + 0.5 * math.sin(a + t * math.pi * 2 * 3.5)) ** 2 * (1 - 0.5 * t)
        v.co.x = x * ridge; v.co.y = y * ridge
    shade_smooth(h); h.data.materials.append(M['gold'])
    h.location = (0.60, 0, 2.0); h.rotation_euler = (0, 0.3, 0); hchild(h)

    C = Vector((0.42, 0, 1.47)); S = Vector((0.66, 0, 1.30))
    for s in (1, -1):
        loc, n = surf.hit(C, (0.62, 0.62 * s, 0.14))
        arc_on(surf, loc, n, s, 0.085, 0.045, M['ink'], None, r=0.013, lash=True)
        loc, n = surf.hit(C, (0.5, 0.62 * s, -0.3))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=32, ring_count=16, radius=1); bl = bpy.context.active_object
        bl.data.materials.append(M['blush']); shade_smooth(bl); orient(bl, loc, n, -0.012); bl.scale = (0.085, 0.06, 0.02)
        loc, n = surf.hit(S, (0.9, 0.3 * s, 0.25))
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=1); ns = bpy.context.active_object
        ns.data.materials.append(M['nose']); shade_smooth(ns); orient(ns, loc, n, 0.0); ns.scale = (0.024, 0.018, 0.012)
        loc, n = surf.hit(S, (0.32, 0.9 * s, -0.4))   # on the side of the snout, below the cheek, so the two halves never meet at the front
        arc_on(surf, loc, n, s, 0.06, -0.022, M['ink'], None, r=0.009)
    # everything made above without a parent that sits on the head goes on the head pivot
    for o in list(bpy.context.scene.objects):
        if o.parent is None and o.name.split('.')[0] in ('arc', 'lash', 'Sphere'): hchild(o)

    # hearts on the hips
    for s in (1, -1):
        loc, n = surf.hit(Vector((-0.24, 0, 0.72)), (-0.05, s, 0.12))
        cu = bpy.data.curves.new('heart', 'CURVE'); cu.dimensions = '2D'; cu.fill_mode = 'BOTH'; cu.extrude = 0.008; cu.bevel_depth = 0.01
        sp = cu.splines.new('BEZIER'); sp.bezier_points.add(1); sp.use_cyclic_u = True
        (p0, p1) = sp.bezier_points
        p0.co = (0, -0.09, 0); p0.handle_left = (0.1, 0.0, 0); p0.handle_right = (-0.1, 0.0, 0)
        p1.co = (0, 0.05, 0); p1.handle_left = (-0.13, 0.13, 0); p1.handle_right = (0.13, 0.13, 0)
        p0.handle_left_type = p0.handle_right_type = p1.handle_left_type = p1.handle_right_type = 'FREE'
        ho = bpy.data.objects.new('heart', cu); ho.data.materials.append(M['heart']); link(ho)
        orient(ho, loc, n, 0.004); child(ho)

    # ---------------- mane: crown and forelock sweeping forward over the brow, locks down both sides of the neck
    mane = empty('mane', (0, 0, 0.00)); hchild(mane)
    L = lambda c, pts, r: lock('mane', pts, r, M[c], mane)
    L('pink',   [(0.12, 0.00, 1.77), (0.40, 0.02, 1.88), (0.66, 0.10, 1.79), (0.82, 0.20, 1.66), (0.76, 0.30, 1.52), (0.66, 0.31, 1.56)], (0.156, 0.078))
    L('lilac',  [(0.10, -0.12, 1.80), (0.38, -0.14, 1.85), (0.64, -0.06, 1.79), (0.80, 0.06, 1.68), (0.75, 0.15, 1.55)], (0.143, 0.065))
    L('yellow', [(0.20, 0.15, 1.77), (0.45, 0.21, 1.83), (0.66, 0.29, 1.78), (0.70, 0.35, 1.62), (0.62, 0.37, 1.54)], (0.117, 0.058))
    L('soft',   [(0.08, -0.25, 1.76), (0.36, -0.29, 1.77), (0.60, -0.27, 1.76), (0.70, -0.22, 1.62), (0.66, -0.15, 1.52)], (0.130, 0.058))
    for s in (1, -1):
        for i, (c, zz, dx) in enumerate((('lilac', 0.30, 0.0), ('yellow', 0.24, 0.06), ('blue', 0.14, 0.12), ('pink', 0.04, 0.17))):
            y = zz * s; x0 = 0.22 - dx; out = 0.05 * s
            L(c, [(x0 + 0.08, y * 0.4, 1.86), (x0 - 0.04, y * 0.85, 1.70), (x0 - 0.13, y, 1.42), (x0 - 0.17, y + out * 0.4, 1.14), (x0 - 0.08, y + out, 0.98), (x0 + 0.03, y + out * 1.3, 1.03)], (0.130, 0.078))
    for i in range(5):
        y = (0, 0.09, -0.09, 0.05, -0.05)[i]; d = (0, 0.03, 0.03, 0.1, 0.1)[i]
        L(('pink', 'soft', 'pink', 'lilac', 'soft')[i], [(0.30 - d, y * 0.5, 1.88 - d * 0.5), (0.05 - d, y, 1.74 - d), (-0.11 - d * 0.5, y * 1.1, 1.45 - d), (-0.13 - d * 0.5, y * 1.2, 1.12 - d), (-0.05, y * 1.3, 0.98 - d)], (0.143, 0.091))

    # ---------------- tail: fat locks arcing out from the rump, falling and curling under
    tail = empty('tailPivot', (-0.46, 0, 0.88)); child(tail)
    bpy.context.view_layer.update()
    for i, (c, y) in enumerate((('pink', 0.0), ('lilac', -0.1), ('yellow', 0.1), ('blue', -0.04), ('soft', 0.06))):
        k = i * 0.03; T = lambda a: (a[0] - 0.46, a[1], a[2] + 0.88)
        o = lock('tail', [T(p) for p in [(0.05, y * 0.5, 0), (-0.18, y, 0.13 - k), (-0.40, y * 1.2, 0.02 - k), (-0.46, y * 1.3, -0.26 - k), (-0.35, y * 1.2, -0.48 - k * 0.5), (-0.20, y, -0.52), (-0.17, y * 0.8, -0.41)]], (0.14 - i * 0.008, 0.07), M[c], None)
        o.parent = tail; o.matrix_parent_inverse = tail.matrix_world.inverted()

    # ---------------- lights: symmetric left to right so frames can be mirrored
    def area(name, loc, size, energy, color='#ffffff'):
        l = bpy.data.lights.new(name, 'AREA'); l.size = size; l.energy = energy; l.color = hexc(color)[:3]
        o = bpy.data.objects.new(name, l); o.location = loc; link(o)
        o.rotation_euler = (Vector((0, 0, 1.0)) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    area('key', (0, -4, 6), 5, 260, '#fff4ec')
    area('top', (0, 0, 7), 6, 120)
    area('rim', (0, 5, 3), 5, 220, '#f1ecff')
    area('fill', (0, -6, 1.5), 6, 70)
    return dict(root=root, body=body, head=head, legs=legs, tail=tail)

def pose(U, yaw=0.0, run=0, ph=0.0, tuck=0):
    s = math.sin(ph); sw = 0.6 * run
    rot = dict(F1=sw * s + tuck * 1.0, F2=sw * math.sin(ph + 0.45) + tuck * 0.85,
               B1=-sw * math.sin(ph + 0.25) - tuck * 1.0, B2=-sw * math.sin(ph + 0.7) - tuck * 0.85)
    for k, a in rot.items(): U['legs'][k].rotation_euler = (0, -a, 0)  # -a: positive swings the hoof forward (+x)
    spread = max(abs(a) for a in rot.values())
    hop = run * 0.08 * abs(s) + (1 - math.cos(spread)) * 0.56 * (1 - tuck)
    U['root'].location = (0, 0, hop)
    U['root'].rotation_euler = (0, 0, -yaw)
    U['body'].rotation_euler = (0, -(run * 0.07 * math.sin(ph + 1.2) - tuck * 0.1), 0)
    U['head'].rotation_euler = (0, -(run * 0.05 * math.sin(ph * 2 + 0.8) + tuck * 0.1), 0)
    U['tail'].rotation_euler = (run * 0.08 * math.sin(ph * 0.5), -(run * 0.12 * math.sin(ph - 0.6) + tuck * 0.35), 0)
    bpy.context.view_layer.update()

def camera(sc):
    cd = bpy.data.cameras.new('cam'); cd.sensor_fit = 'VERTICAL'; cd.sensor_height = 24
    cd.lens = 12 * 3.25    # half sensor / focal = 1 / 3.25, as the site's earlier renderer
    c = bpy.data.objects.new('cam', cd); link(c); sc.camera = c
    el = 0.40; ta = Vector((0, 0, 1.0))
    c.location = ta + Vector((0, -5 * math.cos(el), 5 * math.sin(el)))
    c.rotation_euler = (ta - c.location).to_track_quat('-Z', 'Y').to_euler()
    return c

def render_to_array(sc, path):
    sc.render.filepath = path; bpy.ops.render.render(write_still=True)
    im = bpy.data.images.load(path); a = np.array(im.pixels[:], dtype=np.float32).reshape(im.size[1], im.size[0], 4); bpy.data.images.remove(im)
    return a[::-1]   # top row first

def save_array(a, path):
    h, w = a.shape[:2]; im = bpy.data.images.new('out', w, h, alpha=True)
    im.pixels = a[::-1].ravel().tolist(); im.filepath_raw = path; im.file_format = 'PNG'; im.save()

def visible_bounds(U, cam, sc):
    """the frame's extent in normalised camera coordinates (-1..1)"""
    dg = bpy.context.evaluated_depsgraph_get(); xs, ys = [], []
    for o in sc.objects:
        if o.type not in ('MESH', 'CURVE') or o.hide_render: continue
        ev = o.evaluated_get(dg)
        try: me = ev.to_mesh()
        except Exception: continue
        if me is None: continue
        mw = o.matrix_world
        for v in list(me.vertices)[::3]:
            p = world_to_camera_view(sc, cam, mw @ v.co); xs.append(p.x * 2 - 1); ys.append(p.y * 2 - 1)
        ev.to_mesh_clear()
    return min(xs), max(xs), min(ys), max(ys)

def main():
    mode, out = ARGS[0], ARGS[1]
    sc = reset(); U = build(); cam = camera(sc)
    tmp = out + '.frame.png'
    if mode == 'preview':
        views = [v.split(':') for v in ARGS[2:]] or [['0', 'stand'], ['45', 'stand'], ['90', 'stand'], ['-45', 'stand'], ['0', 'gallop', '2'], ['45', 'gallop', '5'], ['0', 'jump'], ['-90', 'stand']]
        cam.data.lens *= 0.85
        tiles = []
        for v in views:
            pose(U, math.radians(float(v[0])), run=v[1] == 'gallop', ph=float(v[2]) * math.pi / 4 if len(v) > 2 else 0, tuck=v[1] == 'jump')
            tiles.append(render_to_array(sc, tmp))
        cols = min(4, len(tiles)); rows = math.ceil(len(tiles) / cols)
        sheet = np.zeros((rows * CELL, cols * CELL, 4), np.float32)
        for i, t in enumerate(tiles): sheet[(i // cols) * CELL:(i // cols + 1) * CELL, (i % cols) * CELL:(i % cols + 1) * CELL] = t
        save_array(sheet, out); return
    # ---- the sprite sheet: 9 directions (back .. front) x (8 gallop, stand, jump), then one more standing frame
    frames = []
    for u in range(9):
        yaw = math.radians(-90 + 22.5 * u)
        frames += [dict(yaw=yaw, run=1, ph=k * 2 * math.pi / 8) for k in range(8)] + [dict(yaw=yaw), dict(yaw=yaw, tuck=1)]
    frames.append(dict(yaw=math.pi / 2))
    x0 = y0 = 9; x1 = y1 = -9
    for f in frames:
        pose(U, **f); a, b, c, d = visible_bounds(U, cam, sc); x0, x1, y0, y1 = min(x0, a), max(x1, b), min(y0, c), max(y1, d)
    half = max(x1 - x0, y1 - y0) / 2 * 1.04; cx, cy = (x0 + x1) / 2, (y0 + y1) / 2
    cam.data.lens /= half; cam.data.shift_x = cx / (2 * half); cam.data.shift_y = cy / (2 * half)
    COLS = 13; ROWS = math.ceil(len(frames) / COLS)
    sheet = np.zeros((ROWS * CELL, COLS * CELL, 4), np.float32)
    for i, f in enumerate(frames):
        pose(U, **f); t = render_to_array(sc, tmp)
        sheet[(i // COLS) * CELL:(i // COLS + 1) * CELL, (i % COLS) * CELL:(i % COLS + 1) * CELL] = t
    save_array(sheet, out)
    pose(U, 0)
    def cellpt(p):
        v = world_to_camera_view(sc, cam, Vector(p)); return v.x * CELL, (1 - v.y) * CELL
    g0, gx, gz = cellpt((0, 0, 0)), cellpt((0.5, 0, 0)), cellpt((0, -0.5, 0))   # -y is toward the camera
    unit = (gx[0] - g0[0]) * 2
    print('SHEET ' + json.dumps(dict(cell=CELL, cols=COLS, ax=round(g0[0], 2), ay=round(g0[1], 2), unit=round(unit, 2), depth=round((gz[1] - g0[1]) * 2 / unit, 3))))

main()
