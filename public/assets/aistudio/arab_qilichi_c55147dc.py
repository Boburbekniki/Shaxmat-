"""
Arab qilichi (shamshir) - muz animatsiyasi va harakat izi. Blender 4.2+ / 5.x.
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

STEEL = mat("Damashq", (0.5, 0.56, 0.64), 0.22, 1.0)
nt = STEEL.node_tree                                   # damashq po'lati to'lqinlari
tc = nt.nodes.new("ShaderNodeTexCoord"); wv = nt.nodes.new("ShaderNodeTexWave")
wv.bands_direction = 'Z'
wv.inputs["Scale"].default_value = 4.5; wv.inputs["Distortion"].default_value = 14
wv.inputs["Detail"].default_value = 3
rp = nt.nodes.new("ShaderNodeValToRGB")
rp.color_ramp.elements[0].position, rp.color_ramp.elements[0].color = 0.35, (0.12, 0.16, 0.22, 1)
rp.color_ramp.elements[1].position, rp.color_ramp.elements[1].color = 0.65, (0.62, 0.70, 0.80, 1)
nt.links.new(tc.outputs["Object"], wv.inputs["Vector"])
nt.links.new(wv.outputs["Fac"], rp.inputs["Fac"])
nt.links.new(rp.outputs["Color"], nt.nodes["Principled BSDF"].inputs["Base Color"])

GOLD    = mat("Oltin", (0.85, 0.55, 0.16), 0.25, 1.0)
LEATHER = mat("Charm", (0.008, 0.016, 0.05), 0.55)
EDGE    = mat("Muz_tig", (0.15, 0.75, 1.0), 0.2, 0.0, 3.0)
GEM     = mat("Yoqut_muz", (0.01, 0.25, 0.8), 0.04, 0.3, 0.6)
ICE     = mat("Muz", (0.55, 0.85, 1.0), 0.06, 0.0, 0.35, (0.1, 0.5, 1.0))
b = ICE.node_tree.nodes["Principled BSDF"]
b.inputs["Transmission Weight"].default_value = 0.85; b.inputs["IOR"].default_value = 1.31
SNOW    = mat("Qor", (0.7, 0.9, 1.0), 0.5, 0.0, 2.5)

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

pivot = bpy.data.objects.new("Qilich", None); COL.objects.link(pivot)

# ------------------------------ tig' ------------------------------
L = 2.25
def cx(u):  return -0.52 * u**2.3                      # egrilik
def half(u):                                           # yarim eni (uchida yalman)
    w = 0.105 - 0.028*u + 0.035*math.exp(-((u-0.76)/0.09)**2)
    return w * (1 if u < 0.82 else max(0.02, 1 - ((u-0.82)/0.18)**1.7))
def mid(u):  return Vector((cx(u), 0, 0.06 + L*u))
def side(u):                                           # tig'ga ko'ndalang yo'nalish
    t = (mid(min(1, u+.004)) - mid(max(0, u-.004))).normalized()
    return Vector((t.z, 0, -t.x))
def at(u, s, y=0.0):                                   # s: -1 = kesuvchi qirra, +1 = orqa
    return mid(u) + side(u)*(s*half(u)) + Vector((0, y, 0))
def thick(u): return 0.032 * (1 - 0.8*u)

N = 90; U = [i/N for i in range(N+1)]
obj("Tig", *bridge([[at(u,-1), at(u,-.35, thick(u)), at(u,.75, thick(u)), at(u,1),
                     at(u,.75,-thick(u)), at(u,-.35,-thick(u))] for u in U]), STEEL, pivot)
tube("Muz_qirra", [at(u,-1.02) for u in U], [0.009*(1-.6*u)+.002 for u in U], EDGE, pivot, 6)
tube("Orqa_hoshiya", [at(u,1.0) for u in U], [0.008*(1-.7*u)+.001 for u in U], GOLD, pivot, 6)

# oltin islimiy naqsh: o'ralgan ikki novda, barglar, sakkiz qirrali yulduzlar
for y in (-1, 1):
    Y = lambda u: y*(thick(u) + 0.004)
    for ph in (0, math.pi):
        us = [0.05 + 0.50*i/220 for i in range(221)]
        tube("Novda", [at(u, .20 + .42*math.sin(u*62 + ph), Y(u)) for u in us], 0.0045, GOLD, pivot, 6)
    for k in range(10):
        u = 0.075 + k*0.049
        for s in (-.28, .68):
            ball("Barg", at(u, s, Y(u)), 0.011, GOLD, pivot, (1, .5, 1.9), 1)
    for u, R in ((0.60, .052), (0.69, .040)):
        c = at(u, .15, Y(u))
        for rot in (0, math.pi/4):
            sq = [c + Vector((R*math.cos(rot + i*math.pi/2), 0, R*math.sin(rot + i*math.pi/2))) for i in range(5)]
            for p, q in zip(sq, sq[1:]): tube("Yulduz", [p, q], 0.0045, GOLD, pivot, 6)
        ball("Yulduz_markaz", c, 0.014, GEM, pivot, (1, .6, 1))
    for s, a, z in ((.55, .03, .93), (.30, .03, .80)):
        tube("Ariqcha", [at(a + (z-a)*i/60, s, Y(a + (z-a)*i/60)*.8) for i in range(61)],
             0.0035, GOLD if s > .4 else EDGE, pivot, 6)

# ------------------------------ gard (to'siq) ------------------------------
for sx in (-1, 1):
    pts = [(0, 0, .05), (sx*.13, 0, .045), (sx*.24, 0, .02), (sx*.31, 0, .045), (sx*.33, 0, .10),
           (sx*.295, 0, .13), (sx*.265, 0, .105)]
    tube("Gard", pts, [.052, .040, .028, .024, .022, .018, .010], GOLD, pivot, 14)
    ball("Gard_uchi", (sx*.265, 0, .105), .028, GEM, pivot)
    for i in range(4):
        ball("Gard_marjon", (sx*(.07 + .045*i), -.048 + .006*i, .046 - .006*i), .012, GOLD, pivot, sub=1)
for y in (-1, 1):
    plate = [(-.085, .04), (-.045, .14), (0, .27), (.045, .14), (.085, .04), (0, -.04)]
    obj("Langet", *bridge([[Vector((x, y*.036, z)) for x, z in plate],
                           [Vector((x*.85, y*.052, z*.93)) for x, z in plate]]), GOLD, pivot)
    ball("Markaziy_tosh", (0, y*.062, .07), .042, GEM, pivot, (1, .55, 1.25), 1)
    for i in range(20):
        a = 2*math.pi*i/20
        ball("Tosh_halqa", (.058*math.cos(a), y*.058, .07 + .070*math.sin(a)), .009, GOLD, pivot, sub=1)

# ------------------------------ dasta va qabza ------------------------------
def gx(z): return 0.10 * max(0, (-z - .05)/.40)**2
zs = [-.02 - .40*i/30 for i in range(31)]
tube("Dasta", [(gx(z), 0, z) for z in zs], [.048 - .008*math.sin(math.pi*i/30) for i in range(31)], LEATHER, pivot, 16)
for d in (1, -1):
    pts = []
    for i in range(241):
        z = -.02 - .40*i/240; a = d*i*.21
        r = .050 - .008*math.sin(math.pi*i/240)
        pts.append((gx(z) + r*math.cos(a), r*math.sin(a), z))
    tube("Sim", pts, .005, GOLD, pivot, 6)
for z in (-.015, -.22, -.425):
    tube("Halqa", [(gx(z), 0, z+.018), (gx(z), 0, z-.018)], .058, GOLD, pivot, 20)
pom = [(gx(-.43), 0, -.43), (.12, 0, -.50), (.17, 0, -.545), (.235, 0, -.545), (.27, 0, -.505)]
tube("Qabza", pom, [.058, .068, .062, .044, .016], GOLD, pivot, 18)
for y in (-1, 1):
    ball("Qabza_toshi", (.145, y*.062, -.523), .03, GEM, pivot, (1, .5, 1), 1)
ball("Ip_boncugi", (.285, 0, -.49), .024, GEM, pivot)
for k in range(9):
    tube("Popuk", [(.29, 0, -.50), (.31 + .008*(k-4), .006*(k % 3 - 1), -.62), (.30 + .016*(k-4), 0, -.74)],
         [.006, .005, .002], GOLD if k % 3 == 0 else LEATHER, pivot, 5)

# ------------------------------ muz kristallari ------------------------------
ice = []
for u0 in (.02, .10, .19, .31, .45, .58, .71):
    for j in range(random.randint(2, 3)):
        u = u0 + j*.018
        d = side(u)*1.0 + Vector((0, random.uniform(-.5, .5), random.uniform(.5, 1.2)))
        ice.append(crystal("Muz_kristall", at(u, .9), d, random.uniform(.06, .17)*(1 - .4*u),
                           random.uniform(.012, .024), ICE, pivot))
for sx in (-1, 1):
    for j in range(5):
        ice.append(crystal("Muz_gard", (sx*(.14 + .03*j), 0, .03),
                   (sx*random.uniform(.1, .7), random.uniform(-.4, .4), -1),
                   random.uniform(.05, .13), .017, ICE, pivot))
for i, o in enumerate(ice):                             # kristallar "nafas oladi"
    base = o.data.vertices[0].co.copy()
    for v in o.data.vertices: v.co -= base
    o.location = base
    for f in range(1, FRAMES+1, 4):
        s = 1 + .16*math.sin(2*math.pi*3*f/FRAMES + i*1.7)
        o.scale = (s, s, s); o.keyframe_insert('scale', frame=f)

# ------------------------------ harakat ------------------------------
# (kadr, burchak, x, z)
KEYS = [(1, 28, 0, 0), (16, 20, 0, .08), (30, -72, -.25, .10), (40, 138, .25, -.05),
        (48, 158, .30, -.10), (FRAMES+1, 28, 0, 0)]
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
    e[0].color = (0.0, 0.03, 0.35, 1); e[1].color = (0.65, 0.95, 1.0, 1)
    e.new(0.45).color = (0.0, 0.35, 1.0, 1)
    K(mu.outputs[0], rp.inputs["Fac"])
    em = N_("ShaderNodeEmission"); K(rp.outputs["Color"], em.inputs["Color"]); em.inputs["Strength"].default_value = 1.8
    tr = N_("ShaderNodeBsdfTransparent"); mix = N_("ShaderNodeMixShader")
    K(mu.outputs[0], mix.inputs["Fac"]); K(tr.outputs[0], mix.inputs[1]); K(em.outputs[0], mix.inputs[2])
    out = N_("ShaderNodeOutputMaterial"); K(mix.outputs[0], out.inputs["Surface"])
    m.surface_render_method = 'BLENDED'
    return m
TRAIL = glow_mat("Muz_izi")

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

# zarba izida qolib, uchib ketadigan muz parchalari
for i in range(110):
    born = random.uniform(31, 46); u = random.uniform(.35, 1.0)
    p0 = matrix(born) @ at(u, random.uniform(-1.4, .5))
    vel = (p0 - matrix(born - .5) @ at(u, -1))
    vel = vel.normalized()*random.uniform(.004, .022) if vel.length > 1e-4 else Vector()
    vel += Vector((random.uniform(-.006, .006), random.uniform(-.012, .012), random.uniform(-.008, .006)))
    o = crystal("Parcha", (0, 0, 0), (random.uniform(-1,1), random.uniform(-1,1), random.uniform(-1,1)),
                random.uniform(.03, .085), random.uniform(.007, .017), SNOW if i % 2 else ICE, None)
    first, life = int(born)+1, random.randint(14, 24)
    for f in range(first, min(first+life, FRAMES)+1):
        age = f - born; k = max(0.0, 1 - (f-first)/life)
        o.location = p0 + vel*age + Vector((0, 0, -.0006*age*age))
        o.rotation_euler = (age*.21, age*.17, age*.11); o.scale = (k, k, k)
        for d in ('location', 'rotation_euler', 'scale'): o.keyframe_insert(d, frame=f)
    show_only(o, set(range(first, min(first+life, FRAMES))))

# doimiy sekin aylanayotgan qor zarralari
for i in range(70):
    u, a0 = random.uniform(.05, 1.05), random.uniform(0, 6.28)
    r = random.uniform(.13, .34)
    o = ball("Qor", (0, 0, 0), random.uniform(.004, .011), SNOW, pivot, sub=1)
    for f in range(1, FRAMES+1, 3):
        a = a0 + 2*math.pi*f/FRAMES*(1 if i % 2 else 2)
        z = (u + f/FRAMES) % 1.05
        o.location = (cx(z) + r*math.cos(a), r*math.sin(a), L*z)
        o.keyframe_insert('location', frame=f)

# ------------------------------ kamera va yorug'lik ------------------------
cam = bpy.data.cameras.new("Kamera"); cam.type = 'ORTHO'; cam.ortho_scale = 5.6
co = bpy.data.objects.new("Kamera", cam); COL.objects.link(co)
co.location = (0, -10, 0.1); co.rotation_euler = (math.radians(90), 0, 0); sc.camera = co
def light(loc, e, color, size):
    l = bpy.data.lights.new("Nur", 'AREA'); l.energy, l.color, l.size = e, color, size
    o = bpy.data.objects.new("Nur", l); COL.objects.link(o); o.location = loc
    o.rotation_euler = (Vector((0, 0, .7)) - o.location).to_track_quat('-Z', 'Y').to_euler()
light((2.5, -3, 3), 180, (1, .93, .84), 2)
light((-3, -2, 0), 90, (.25, .55, 1), 2)
light((0, 2, 2.5), 160, (.3, .7, 1), 2)
w = bpy.data.worlds.new("Fon"); sc.world = w; w.use_nodes = True
w.node_tree.nodes["Background"].inputs["Color"].default_value = (0.004, 0.009, 0.022, 1)
sc.render.engine = 'CYCLES'; sc.cycles.samples = 64
sc.cycles.transparent_max_bounces = 32
sc.view_settings.view_transform = 'Standard'
sc.render.resolution_x = sc.render.resolution_y = 1080
sc.frame_set(1)
for scr in bpy.data.screens:
    for a in scr.areas:
        if a.type == 'VIEW_3D': a.spaces.active.shading.type = 'RENDERED'
print("Tayyor!")
