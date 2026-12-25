"""
Ertak nayzasi - oq dasta, oltin kristall uch, zarrin nur izi. Blender 4.2+ / 5.x.
Scripting > Open > Run Script, Numpad 0, keyin Space.
DIQQAT: sahnadagi hamma obyektlar o'chiriladi - yangi faylda ishga tushiring.
"""
import bpy, bmesh, math, random
from mathutils import Vector, Matrix
random.seed(3)

for o in list(bpy.data.objects): bpy.data.objects.remove(o, do_unlink=True)
for a in list(bpy.data.actions): bpy.data.actions.remove(a)
sc = bpy.context.scene; COL = sc.collection
FRAMES = 72
sc.frame_start, sc.frame_end, sc.render.fps = 1, FRAMES, 24

# ------------------------------ materiallar ------------------------------
def mat(name, color, rough=0.4, metal=0.0, emit=0.0, ecolor=None):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*color, 1)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    if emit:
        b.inputs["Emission Color"].default_value = (*(ecolor or color), 1)
        b.inputs["Emission Strength"].default_value = emit
    return m

PEARL = mat("Sadaf", (0.86, 0.84, 0.80), 0.18, 0.25, 0.08, (1.0, 0.95, 0.85))
GOLD  = mat("Oltin", (1.0, 0.62, 0.14), 0.2, 1.0)
CRYS  = mat("Oltin_kristall", (1.0, 0.68, 0.10), 0.05, 0.35, 0.45, (1.0, 0.5, 0.02))
CRYS2 = mat("Oq_kristall", (1.0, 0.93, 0.70), 0.04, 0.2, 0.7, (1.0, 0.78, 0.3))
CORE  = mat("Nur_ozak", (1.0, 0.85, 0.35), 0.3, 0.0, 4.0)
SPARK = mat("Uchqun", (1.0, 0.78, 0.25), 0.4, 0.0, 4.0)

# ------------------------------ yordamchilar ------------------------------
def obj(name, verts, faces, m, parent=None, smooth=False):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], faces)
    bm = bmesh.new(); bm.from_mesh(me)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces); bm.to_mesh(me); bm.free()
    me.materials.append(m)
    if smooth:
        for p in me.polygons: p.use_smooth = True
        me.set_sharp_from_angle(angle=math.radians(45))
    o = bpy.data.objects.new(name, me); COL.objects.link(o); o.parent = parent
    return o

def bridge(rings):
    n = len(rings[0]); v = [p for r in rings for p in r]; f = []
    for i in range(len(rings) - 1):
        for j in range(n):
            k = (j + 1) % n
            f.append((i*n+j, i*n+k, (i+1)*n+k, (i+1)*n+j))
    f.append(tuple(range(n))); f.append(tuple(range((len(rings)-1)*n, len(rings)*n)))
    return v, f

def tube(name, pts, radii, m, parent, seg=10):
    pts = [Vector(p) for p in pts]
    if not isinstance(radii, (list, tuple)): radii = [radii] * len(pts)
    rings = []
    for i, p in enumerate(pts):
        t = (pts[min(i+1, len(pts)-1)] - pts[max(i-1, 0)]).normalized()
        a = t.cross(Vector((0, 1, 0)))
        if a.length < 1e-3: a = t.cross(Vector((1, 0, 0)))
        a.normalize(); c = t.cross(a)
        rings.append([p + (a*math.cos(u) + c*math.sin(u))*radii[i]
                      for u in (2*math.pi*j/seg for j in range(seg))])
    return obj(name, *bridge(rings), m, parent, True)

def ball(name, pos, r, m, parent, scale=(1, 1, 1), sub=2):
    bm = bmesh.new(); bmesh.ops.create_icosphere(bm, subdivisions=sub, radius=r)
    bmesh.ops.scale(bm, vec=scale, verts=bm.verts)
    me = bpy.data.meshes.new(name); bm.to_mesh(me); bm.free(); me.materials.append(m)
    o = bpy.data.objects.new(name, me); COL.objects.link(o); o.parent = parent; o.location = pos
    return o

def crystal(name, base, direction, length, r, m, parent):
    d = Vector(direction).normalized()
    a = d.orthogonal().normalized(); c = d.cross(a)
    ring = lambda h, rr: [Vector(base) + d*h + (a*math.cos(u) + c*math.sin(u))*rr
                          for u in (2*math.pi*j/6 for j in range(6))]
    return obj(name, *bridge([ring(0, r*.6), ring(length*.62, r), ring(length, r*.04)]), m, parent)

pivot = bpy.data.objects.new("Nayza", None); COL.objects.link(pivot)

# ------------------------------ iz va zarralar uchun o'q ------------------
L = 2.25
def cx(u): return 0.0
def at(u, s, y=0.0): return Vector((s*0.04, y, 0.55 + 1.85*u))   # nayza uchi bo'ylab

def facet(name, sections, m, n=4, rot=0.0, flat=1.0):
    """Qirrali kristall: sections = [(z, radius_x)], flat = qalinlik nisbati."""
    rings = [[Vector((r*math.cos(rot + 2*math.pi*j/n), r*flat*math.sin(rot + 2*math.pi*j/n), z))
              for j in range(n)] for z, r in sections]
    return obj(name, *bridge(rings), m, pivot)

# ------------------------------ kristall uch ------------------------------
facet("Uch", [(1.30, .03), (1.45, .15), (1.62, .21), (1.95, .13), (2.42, .002)], CRYS, 4, 0, .36)
for y in (-1, 1):
    tube("Uch_qovurga", [(0, y*.034, 1.34), (0, y*.080, 1.62), (0, y*.050, 1.95), (0, 0, 2.40)],
         [.012, .016, .010, .001], CORE, pivot, 6)
for sx in (-1, 1):
    tube("Uch_hoshiya", [(sx*.03, 0, 1.30), (sx*.15, 0, 1.45), (sx*.212, 0, 1.62), (sx*.132, 0, 1.95), (0, 0, 2.43)],
         [.012, .013, .013, .009, .002], GOLD, pivot, 8)

# oltin "qanotlar" - qatlamli patlar va kristall uchlari
for sx in (-1, 1):
    for k in range(4):
        z = 1.30 - .075*k; w = 1 - .14*k
        pts = [(sx*.04, 0, z), (sx*.20*w, 0, z-.02), (sx*.36*w, 0, z+.09), (sx*.43*w, 0, z+.27), (sx*.39*w, 0, z+.42)]
        tube("Pat", pts, [.040*w, .046*w, .032*w, .018*w, .002], GOLD if k % 2 == 0 else PEARL, pivot, 8)
    crystal("Qanot_kristali", (sx*.37, 0, 1.55), (sx*.25, 0, 1), .26, .040, CRYS2, pivot)
    ball("Qanot_marvaridi", (sx*.27, -.05, 1.30), .028, CRYS2, pivot, sub=1)

# bo'yin: gul-toj, markaziy tosh
facet("Boyin", [(1.04, .05), (1.12, .10), (1.20, .062), (1.32, .085)], GOLD, 12)
for y in (-1, 1):
    ball("Markaz_toshi", (0, y*.10, 1.24), .070, CRYS2, pivot, (1, .55, 1.35), 1)
    for i in range(18):
        a = 2*math.pi*i/18
        ball("Tosh_halqa", (.092*math.cos(a), y*.098, 1.24 + .120*math.sin(a)), .013, GOLD, pivot, sub=1)
for i in range(10):
    a = 2*math.pi*i/10
    crystal("Toj", (.07*math.cos(a), .07*math.sin(a), 1.14), (math.cos(a), math.sin(a), -.9 if i % 2 else 1.3),
            .17 if i % 2 else .13, .024, CRYS if i % 2 else CRYS2, pivot)

# ------------------------------ oq dasta ------------------------------
tube("Dasta", [(0, 0, -1.72 + 2.80*i/40) for i in range(41)], .048, PEARL, pivot, 16)
for ph in (0, math.pi):                                 # ikki oltin novda o'ralib chiqadi
    zs = [-1.60 + 2.55*i/420 for i in range(421)]
    tube("Novda", [(.056*math.cos(z*11 + ph), .056*math.sin(z*11 + ph), z) for z in zs], .0065, GOLD, pivot, 6)
    for k in range(1, 18):
        z = -1.60 + .145*k; a = z*11 + ph
        crystal("Barg", (.056*math.cos(a), .056*math.sin(a), z), (math.cos(a), math.sin(a), 1.2), .07, .014, GOLD, pivot)
for z in (-1.66, -1.02, -.34, .34, .96):
    tube("Halqa", [(0, 0, z-.035), (0, 0, z+.035)], .070, GOLD, pivot, 20)
    for dz in (-.05, .05):
        for i in range(16):
            a = 2*math.pi*i/16
            ball("Marjon", (.070*math.cos(a), .070*math.sin(a), z+dz), .012, GOLD, pivot, sub=1)
    ball("Halqa_toshi", (0, -.072, z), .028, CRYS2, pivot, (1, .6, 1), 1)
# pastki uch
facet("Pastki_uch", [(-1.72, .075), (-1.84, .10), (-2.15, .002)], CRYS, 6)
for i in range(6):
    a = 2*math.pi*i/6
    crystal("Pastki_toj", (.06*math.cos(a), .06*math.sin(a), -1.74), (math.cos(a)*.7, math.sin(a)*.7, -1), .18, .022, CRYS2, pivot)
# oq ipak tasmalar (hilpiraydi)
ribbons = []
for sx in (-1, 1):
    pts = [(0, 0, 0)] + [(sx*(.05 + .022*i), .015*math.sin(i), -.075*i + .010*i*i*.35) for i in range(1, 11)]
    o = tube("Tasma", pts, [.022 - .0018*i for i in range(11)], PEARL, pivot, 6)
    o.location = (sx*.06, 0, 1.06); ribbons.append((o, sx))
for o, sx in ribbons:
    for f in range(1, FRAMES+1, 3):
        o.rotation_euler = (.25*math.sin(4*math.pi*f/FRAMES + sx), sx*(.2 + .35*math.sin(6*math.pi*f/FRAMES)), 0)
        o.keyframe_insert('rotation_euler', frame=f)

# uch atrofida aylanuvchi kristallar halqasi
halo = bpy.data.objects.new("Nur_halqasi", None); COL.objects.link(halo)
halo.parent = pivot; halo.location = (0, 0, 1.68)
for i in range(9):
    a = 2*math.pi*i/9
    p = (.42*math.cos(a), .42*math.sin(a), .07*math.sin(3*a))
    crystal("Halqa_kristali", p, (0, 0, 1), .085, .020, CRYS2, halo)
    crystal("Halqa_kristali", p, (0, 0, -1), .085, .020, CRYS2, halo)
for f in range(1, FRAMES+1):
    halo.rotation_euler = (.25, 0, 2*math.pi*2*(f-1)/FRAMES); halo.keyframe_insert('rotation_euler', frame=f)

# ------------------------------ harakat ------------------------------
# (kadr, burchak, x, z)
KEYS = [(1, 22, 0, 0), (14, 14, 0, .14), (26, -65, -.20, .06), (38, 110, .15, 0),
        (46, 135, .20, -.05), (64, 372, 0, .08), (FRAMES+1, 382, 0, 0)]
def pose(f):
    f = 1 + (f - 1) % FRAMES
    for a, b in zip(KEYS, KEYS[1:]):
        if a[0] <= f <= b[0]:
            k = (f - a[0])/(b[0] - a[0]); k = k*k*(3 - 2*k)
            return [a[i] + (b[i]-a[i])*k for i in (1, 2, 3)]
def matrix(f):
    ang, x, z = pose(f)
    return Matrix.Translation((x, 0, z)) @ Matrix.Rotation(math.radians(ang), 4, 'Y')
for f in range(1, FRAMES+1):
    ang, x, z = pose(f)
    pivot.location = (x, 0, z); pivot.rotation_euler = (0, math.radians(ang), 0)
    pivot.keyframe_insert('location', frame=f); pivot.keyframe_insert('rotation_euler', frame=f)

# ------------------------------ muz izi (har kadr uchun alohida mesh) -------
def glow_mat(name):
    m = bpy.data.materials.new(name); m.use_nodes = True
    nt = m.node_tree; nt.nodes.clear(); N_ = nt.nodes.new; K = nt.links.new
    at_ = N_("ShaderNodeAttribute"); at_.attribute_name = "kuch"
    uv = N_("ShaderNodeAttribute"); uv.attribute_name = "oqim"   # izning o'z koordinatasi
    mp = N_("ShaderNodeVectorMath"); mp.operation = 'MULTIPLY'; mp.inputs[1].default_value = (2.5, 30, 1)
    K(uv.outputs["Vector"], mp.inputs[0])
    no = N_("ShaderNodeTexNoise")
    no.inputs["Scale"].default_value = 1; no.inputs["Detail"].default_value = 4
    K(mp.outputs[0], no.inputs["Vector"])
    mr = N_("ShaderNodeMapRange"); mr.inputs["From Min"].default_value = .38; mr.inputs["From Max"].default_value = .68
    K(no.outputs["Fac"], mr.inputs["Value"])
    mu = N_("ShaderNodeMath"); mu.operation = 'MULTIPLY'
    K(at_.outputs["Fac"], mu.inputs[0]); K(mr.outputs["Result"], mu.inputs[1])
    rp = N_("ShaderNodeValToRGB"); e = rp.color_ramp.elements
    e[0].color = (0.35, 0.08, 0.0, 1); e[1].color = (1.0, 0.95, 0.65, 1)
    e.new(0.45).color = (1.0, 0.48, 0.02, 1)
    K(mu.outputs[0], rp.inputs["Fac"])
    em = N_("ShaderNodeEmission"); K(rp.outputs["Color"], em.inputs["Color"]); em.inputs["Strength"].default_value = 1.8
    tr = N_("ShaderNodeBsdfTransparent"); mix = N_("ShaderNodeMixShader")
    K(mu.outputs[0], mix.inputs["Fac"]); K(tr.outputs[0], mix.inputs[1]); K(em.outputs[0], mix.inputs[2])
    out = N_("ShaderNodeOutputMaterial"); K(mix.outputs[0], out.inputs["Surface"])
    m.surface_render_method = 'BLENDED'
    return m
TRAIL = glow_mat("Zarrin_iz")

def show_only(o, frames_on):
    prev = None
    for f in range(1, FRAMES+1):
        v = f in frames_on
        if v != prev:
            o.hide_viewport = o.hide_render = not v
            o.keyframe_insert('hide_viewport', frame=f); o.keyframe_insert('hide_render', frame=f)
            prev = v

def speed(f): return abs(pose(f)[0] - pose(f-1)[0])
ROWS = [.22 + .78*i/12 for i in range(13)]              # tig' bo'ylab
for f in range(1, FRAMES+1):
    steps, back = 48, 9.0                               # oxirgi 9 kadrlik iz
    if max(speed(f - j) for j in range(8)) < 6: continue
    verts, val, uvs, faces = [], [], [], []
    for i in range(steps+1):
        age = i/steps; t = f - back*age
        M = matrix(t); v = min(1.0, max(0.0, (speed(t) - 4)/14))
        for r, u in enumerate(ROWS):
            s = -1 + .15*math.sin(17*age + r)*age
            verts.append(M @ (at(u, s) + Vector((0, .02, 0))))
            edge = (r/(len(ROWS)-1))**2.6
            uvs.append((age + .02*f, u, 0))
            val.append(max(0.0, (1-age)**1.4 * v * (.12 + 1.35*edge)))
    n = len(ROWS)
    for i in range(steps):
        for r in range(n-1):
            a = i*n + r; faces.append((a, a+1, a+n+1, a+n))
    o = obj(f"Iz_{f:02d}", verts, faces, TRAIL)
    attr = o.data.attributes.new("kuch", 'FLOAT', 'POINT')
    for i, v in enumerate(val): attr.data[i].value = v
    uvattr = o.data.attributes.new("oqim", 'FLOAT_VECTOR', 'POINT')
    for i, v in enumerate(uvs): uvattr.data[i].vector = v
    o.visible_shadow = False
    show_only(o, {f})

def star(name, r, parent=None):
    pts = [Vector((0, 0, 0))]
    v = [Vector((math.sin(i*math.pi/4)*(r if i % 2 == 0 else r*.16), 0,
                 math.cos(i*math.pi/4)*(r if i % 2 == 0 else r*.16))) for i in range(8)]
    return obj(name, [Vector((0, 0, 0))] + v, [(0, 1+i, 1+(i+1) % 8) for i in range(8)], SPARK, parent)

# iz bo'ylab qolib miltillaydigan yulduzlar
for i in range(170):
    born = random.uniform(27, 63); u = random.uniform(.3, 1.05)
    p0 = matrix(born) @ at(u, random.uniform(-4, 4))
    vel = Vector((random.uniform(-.006, .006), 0, random.uniform(-.008, .004)))
    o = star("Yulduzcha", random.uniform(.025, .095) if i % 6 == 0 else random.uniform(.012, .040))
    first, life = int(born)+1, random.randint(12, 26)
    last = min(first+life, FRAMES)
    if first >= last: continue
    for f in range(first, last+1):
        age = f - born; k = max(0.0, 1 - (f-first)/life)
        o.location = p0 + vel*age + Vector((0, -.05, 0))
        tw = k*(.65 + .35*math.sin(age*1.3 + i)); o.scale = (tw, tw, tw)
        o.keyframe_insert('location', frame=f); o.keyframe_insert('scale', frame=f)
    show_only(o, set(range(first, last)))

# butun sahnada suzib yuruvchi sehrli chang
for i in range(90):
    p = Vector((random.uniform(-2.7, 2.7), random.uniform(-.5, 1.0), random.uniform(-2.6, 2.7)))
    o = ball("Chang", p, random.uniform(.004, .010), SPARK, None, sub=1)
    for f in range(1, FRAMES+1, 3):
        a = 2*math.pi*f/FRAMES + i
        o.location = p + Vector((.08*math.sin(a), 0, .10*math.cos(a)))
        k = .6 + .4*math.sin(2*a); o.scale = (k, k, k)
        o.keyframe_insert('location', frame=f); o.keyframe_insert('scale', frame=f)

# ------------------------------ kamera va yorug'lik ------------------------
cam = bpy.data.cameras.new("Kamera"); cam.type = 'ORTHO'; cam.ortho_scale = 5.6
co = bpy.data.objects.new("Kamera", cam); COL.objects.link(co)
co.location = (0, -10, 0.1); co.rotation_euler = (math.radians(90), 0, 0); sc.camera = co
def light(loc, e, color, size):
    l = bpy.data.lights.new("Nur", 'AREA'); l.energy, l.color, l.size = e, color, size
    o = bpy.data.objects.new("Nur", l); COL.objects.link(o); o.location = loc
    o.rotation_euler = (Vector((0, 0, .7)) - o.location).to_track_quat('-Z', 'Y').to_euler()
light((2.5, -3, 3), 180, (1, .93, .84), 2)
light((-3, -2, 0), 80, (.6, .55, 1), 2)
light((0, 2, 2.5), 160, (1, .75, .3), 2)
w = bpy.data.worlds.new("Fon"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.010, 0.005, 0.028, 1)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 64
sc.cycles.transparent_max_bounces = 32
sc.view_settings.view_transform = 'Standard'
sc.render.resolution_x = sc.render.resolution_y = 1080
sc.frame_set(1)
for scr in bpy.data.screens:
    for a in scr.areas:
        if a.type == 'VIEW_3D': a.spaces.active.shading.type = 'RENDERED'
print("Tayyor!")
