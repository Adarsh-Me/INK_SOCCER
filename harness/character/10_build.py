"""Build the footballer from the UAL2 mannequin.

Strategy (per CHARACTER-BRIEF.md):
  * keep the imported armature + skinned mesh as the skeleton/weight source
  * reshape the ORIGINAL body verts (footballer proportions)
  * bisect the body on the garment boundary planes so every cut edge is a clean
    circle instead of a staircase of whole triangles
  * duplicate the REGIONS of the existing mesh, push copies out along their
    vertex normals -> garments that inherit skin weights for free
  * close every cut shell with a rim back onto the body so nothing is open/hollow
  * 8 flat materials, no textures, no vertex colours

Run:
  blender --background --factory-startup --python 10_build.py -- [--tag NAME]
"""
import bpy, bmesh, os, sys, json, math
from mathutils import Vector, Matrix, kdtree

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
OUT = os.path.join(ROOT, "harness", "character", "out")
SRC = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAG = argv[argv.index("--tag") + 1] if "--tag" in argv else "footballer"
USE_RIM = "--norim" not in argv
NO_PROP = "--noprop" in argv
NO_COLOR = "--nocolor" in argv

GLB_OUT = os.path.join(OUT, TAG + ".glb")
BLEND_OUT = os.path.join(OUT, TAG + ".blend")
JSON_OUT = os.path.join(OUT, "metrics.json")

# ---------------------------------------------------------------------------- config
C = {
    "jersey_z": (1.000, 1.545),   # hem hangs over the shorts waistband .. collar
    "sleeve_x": 0.440,            # sleeve ends just above the elbow band (0.44-0.52)
    "shorts_z": (0.705, 1.090),   # mid-thigh .. hidden waistband
    "sock_z":   (0.135, 0.500),   # ankle .. just below the knee
    "boot_z":   0.155,            # boot cuff top (overlaps the sock bottom)
    "hair_z":   1.690,
    "hair_front_add": 0.062,
    "d_jersey": 0.023,
    "d_jersey_hem": 0.009,        # extra flare where the jersey hangs over the shorts
    "d_shorts": 0.025,
    "d_socks": 0.016,
    "d_boots": 0.024,
    "d_hair": 0.016,
    "sole_floor": 0.0009,
    "cuff_x": 0.395,
    "band_z": (1.183, 1.226),
    "collar": dict(z0=1.4980, z1=1.5330, r=0.0065),   # generated trim ring round the neck
}

SLOT = {"K_Skin": 0, "K_Jersey": 1, "K_Trim": 2, "K_Shorts": 3,
        "K_Socks": 4, "K_Boots": 5, "K_Hair": 6, "K_Eyes": 7}
SLOT_ORDER = ["K_Skin", "K_Jersey", "K_Trim", "K_Shorts", "K_Socks", "K_Boots", "K_Hair", "K_Eyes"]
SRGB = {"K_Skin": "D9A173", "K_Jersey": "2F6FD0", "K_Trim": "F2F2F2", "K_Shorts": "1B2A48",
        "K_Socks": "F5F5F5", "K_Boots": "141018", "K_Hair": "241A2E", "K_Eyes": "141018"}

TORSO_G = {"spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r"}
ARM_G = {"upperarm_l", "upperarm_r"}
THIGH_G = {"thigh_l", "thigh_r", "pelvis"}
CALF_G = {"calf_l", "calf_r"}
FOOT_G = {"foot_l", "foot_r", "ball_l", "ball_r"}
HEAD_G = {"Head"}


def smoothstep(a, b, x):
    if a == b:
        return 1.0 if x >= b else 0.0
    t = (x - a) / (b - a)
    t = 0.0 if t < 0 else (1.0 if t > 1 else t)
    return t * t * (3.0 - 2.0 * t)


def s2lin(hexstr):
    out = []
    for i in (0, 2, 4):
        c = int(hexstr[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return out


# ---------------------------------------------------------------------------- scene
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=SRC)
for ob in list(bpy.data.objects):
    if ob.name in ('Mannequin', 'Armature') and ob.type in ('MESH', 'ARMATURE'):
        continue
    print("REMOVING", ob.type, ob.name)
    bpy.data.objects.remove(ob, do_unlink=True)

arm = bpy.data.objects["Armature"]
ob = bpy.data.objects["Mannequin"]
me = ob.data
print("BASE verts=%d polys=%d mats=%s vgroups=%d bones=%d actions=%d" % (
    len(me.vertices), len(me.polygons), [m.name for m in me.materials],
    len(ob.vertex_groups), len(arm.data.bones), len(bpy.data.actions)))

if arm.animation_data:
    arm.animation_data.action = None
    for tr in arm.animation_data.nla_tracks:
        tr.mute = True
for pb in arm.pose.bones:
    pb.matrix_basis = Matrix()
bpy.context.view_layer.update()

gnames = [g.name for g in ob.vertex_groups]
GIDX = {n: i for i, n in enumerate(gnames)}

# ---------------------------------------------------------------------------- 1. proportions
if not NO_PROP:
    n_moved = 0
    for v in me.vertices:
        ox, oy, oz = v.co
        dx = dy = dz = 0.0
        ax = abs(ox)
        sgn = 1.0 if ox >= 0 else -1.0

        # (a) broader chest / rib cage
        w = smoothstep(1.235, 1.360, oz) * (1.0 - smoothstep(1.495, 1.560, oz))
        lat = smoothstep(0.020, 0.090, ax) * (1.0 - smoothstep(0.150, 0.238, ax))
        dx += ox * 0.115 * w * lat

        # (b) deltoid / shoulder cap
        s = (smoothstep(0.085, 0.200, ax) * (1.0 - smoothstep(0.245, 0.330, ax))
             * smoothstep(1.285, 1.360, oz) * (1.0 - smoothstep(1.545, 1.600, oz)))
        dx += sgn * 0.014 * s

        # (c) flatten the mannequin bust -> male chest
        f = 0.36 * smoothstep(1.135, 1.220, oz) * (1.0 - smoothstep(1.300, 1.385, oz))
        if oy < -0.02:
            dy += (oy + 0.02) * (-f)

        # (d) narrower waist
        wm = smoothstep(0.975, 1.070, oz) * (1.0 - smoothstep(1.120, 1.200, oz))
        dx -= ox * 0.062 * wm
        dy -= oy * 0.050 * wm

        # (e) slightly narrower hips
        hm = smoothstep(0.775, 0.880, oz) * (1.0 - smoothstep(0.985, 1.060, oz))
        dx -= ox * 0.038 * hm

        # (f) fuller calves
        cm = smoothstep(0.130, 0.245, oz) * (1.0 - smoothstep(0.380, 0.505, oz))
        if ax > 0.02 and oz < 0.60:
            dx += (ox - sgn * 0.089) * 0.070 * cm
        dy += (oy - 0.020) * 0.085 * cm
        dy += 0.005 * cm

        if dx or dy or dz:
            v.co = (ox + dx, oy + dy, oz + dz)
            n_moved += 1
    me.update()
    print("PROPORTIONS: moved %d verts" % n_moved)

# ---------------------------------------------------------------------------- materials
for m in list(bpy.data.materials):
    bpy.data.materials.remove(m)
me.materials.clear()
for name in SLOT_ORDER:
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    lin = s2lin(SRGB[name])
    bsdf.inputs["Base Color"].default_value = (lin[0], lin[1], lin[2], 1.0)
    bsdf.inputs["Roughness"].default_value = 0.82
    bsdf.inputs["Metallic"].default_value = 0.0
    mat.diffuse_color = (lin[0], lin[1], lin[2], 1.0)
    mat.roughness = 0.82
    me.materials.append(mat)
print("MATERIAL SLOTS:", [m.name for m in me.materials])

# ---------------------------------------------------------------------------- 2. eye placement
bpy.context.view_layer.update()
eye_specs = []
for sx in (-1.0, 1.0):
    ex, ez = sx * 0.0330, 1.7050
    ok, loc, nor, idx = ob.ray_cast(Vector((ex, -1.0, ez)), Vector((0, 1, 0)), distance=3.0)
    if not ok:
        loc, nor = Vector((ex, -0.109, ez)), Vector((0, -1, 0))
    print("EYE sx=%+.0f surface=(%.4f,%.4f,%.4f) normal=(%.3f,%.3f,%.3f)" % (
        sx, loc.x, loc.y, loc.z, nor.x, nor.y, nor.z))
    eye_specs.append((loc.copy(), nor.normalized(), sx))
print("HEAD TOP z=%.4f" % max(v.co.z for v in me.vertices))

# ---------------------------------------------------------------------------- 3. bmesh: cuts first
bm = bmesh.new()
bm.from_mesh(me)
bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()

def bisect(co, no):
    res = bmesh.ops.bisect_plane(
        bm, geom=list(bm.verts) + list(bm.edges) + list(bm.faces),
        dist=1e-6, plane_co=co, plane_no=no, use_snap_center=False,
        clear_outer=False, clear_inner=False)
    nv = sum(1 for g in res["geom_cut"] if isinstance(g, bmesh.types.BMVert))
    print("BISECT %s %s -> %d new verts" % (tuple(round(x, 3) for x in co),
                                            tuple(round(x, 3) for x in no), nv))

# v3: the band_z cuts existed only so the trim band could be painted per face.
# With the trim gone they would leave a slice of the torso OUT of the jersey
# shell, which shows up as a skin-coloured seam straight across the chest.
for z in (C["boot_z"], C["sock_z"][1], C["shorts_z"][0], C["jersey_z"][0], C["shorts_z"][1]):
    bisect((0, 0, z), (0, 0, 1))
for x in (-C["sleeve_x"], C["sleeve_x"]):
    bisect((x, 0, 0), (1, 0, 0))

bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()
bm.verts.index_update()
bm.normal_update()
print("AFTER CUTS verts=%d faces=%d" % (len(bm.verts), len(bm.faces)))

dl = bm.verts.layers.deform.verify()
dom = {}
for v in bm.verts:
    dv = v[dl]
    if len(dv):
        dom[v] = max(dv.keys(), key=lambda kk: dv[kk])
    else:
        dom[v] = -1
n_unw = sum(1 for v in bm.verts if dom[v] < 0)
print("UNWEIGHTED after cuts: %d" % n_unw)
if n_unw:
    # interpolate from the nearest weighted vertex
    good = [v for v in bm.verts if dom[v] >= 0]
    for v in [v for v in bm.verts if dom[v] < 0]:
        nb = min(good, key=lambda g: (g.co - v.co).length)
        for k, w in nb[dl].items():
            v[dl][k] = w
        dom[v] = max(v[dl].keys(), key=lambda kk: v[dl][kk])
    print("UNWEIGHTED after repair: %d" % sum(1 for v in bm.verts if dom[v] < 0))

GNAME = lambda v: gnames[dom.get(v, -1)] if dom.get(v, -1) >= 0 else "?"
orig_faces = list(bm.faces)
print("BMesh in: verts=%d faces=%d" % (len(bm.verts), len(orig_faces)))
for f in orig_faces:
    f.material_index = SLOT["K_Skin"]


def gset(f):
    return {GNAME(v) for v in f.verts}


def cen(f):
    c = Vector((0, 0, 0))
    for v in f.verts:
        c += v.co
    return c / len(f.verts)


def hairline(y):
    return C["hair_z"] + C["hair_front_add"] * smoothstep(-0.020, -0.075, y)


def classify(f):
    c = cen(f)
    gs = gset(f)
    if gs & FOOT_G:
        return "boots"
    if (gs & CALF_G) and c.z < C["boot_z"]:
        return "boots"
    if (gs & CALF_G) and C["sock_z"][0] <= c.z <= C["sock_z"][1]:
        return "socks"
    if (gs & THIGH_G) and C["shorts_z"][0] <= c.z <= C["shorts_z"][1]:
        return "shorts"
    if C["jersey_z"][0] <= c.z <= C["jersey_z"][1] and (gs & (TORSO_G | ARM_G)):
        if (gs & ARM_G) and abs(c.x) > C["sleeve_x"]:
            pass
        else:
            return "jersey"
    if (gs & HEAD_G) and c.z > 1.680 and abs(c.x) < 0.125 and c.z >= hairline(c.y):
        return "hair"
    return None


groups = {"jersey": [], "shorts": [], "socks": [], "boots": [], "hair": []}
for f in orig_faces:
    k = classify(f)
    if k:
        groups[k].append(f)
for k in groups:
    zs = [cen(f).z for f in groups[k]]
    print("SELECT %-7s faces=%4d  z[%.3f,%.3f]" % (k, len(groups[k]),
                                                   min(zs) if zs else 0, max(zs) if zs else 0))


def jersey_mat(f):
    # v3: no per-face trim. Painting a z-band and the cuffs turned single
    # triangles white, which read as a zig-zag zipper down the chest and around
    # the arms. A solid kit with a generated collar ring looks cleaner.
    return SLOT["K_Jersey"]


def jersey_d(v):
    d = C["d_jersey"] + C["d_jersey_hem"] * (1.0 - smoothstep(1.100, 1.220, v.co.z))
    if GNAME(v) in ("upperarm_l", "upperarm_r"):
        d = C["d_jersey"] + 0.0035 * smoothstep(0.250, 0.440, abs(v.co.x))
    return d


def boots_d(v):
    return C["d_boots"] * (0.35 if v.co.z < 0.02 else 1.0)


def hair_d(v):
    return C["d_hair"] * (1.0 - 0.63 * smoothstep(1.775, 1.829, v.co.z))


def boot_mod(v, p):
    if p.z < C["sole_floor"]:
        p.z = C["sole_floor"]
    return p


def hair_mod(v, p):
    if p.z > 1.8375:
        p.z = 1.8375
    return p


SPECS = [
    ("jersey", jersey_d, jersey_mat, None),
    ("shorts", lambda v: C["d_shorts"], lambda f: SLOT["K_Shorts"], None),
    ("socks", lambda v: C["d_socks"], lambda f: SLOT["K_Socks"], None),
    ("boots", boots_d, lambda f: SLOT["K_Boots"], boot_mod),
    ("hair", hair_d, lambda f: SLOT["K_Hair"], hair_mod),
]

# --- clearance reference: snapshot of the framed body surface -------------
BODY_VERTS = [v.co.copy() for v in bm.verts]
BODY_NORMALS = [v.normal.copy() for v in bm.verts]


class _BV:
    __slots__ = ("co", "normal")

    def __init__(self, co, no):
        self.co = co
        self.normal = no


BODY_VERTS = [_BV(c, n) for c, n in zip(BODY_VERTS, BODY_NORMALS)]
BODY_KDTREE = kdtree.KDTree(len(BODY_VERTS))
for _i, _b in enumerate(BODY_VERTS):
    BODY_KDTREE.insert(_b.co, _i)
BODY_KDTREE.balance()
print("CLEARANCE reference:", len(BODY_VERTS), "body verts")

report = {}
for name, dfun, mfun, post in SPECS:
    faces = groups[name]
    if not faces:
        report[name] = dict(faces=0)
        continue
    vmap = {}
    new_faces = []
    for f in faces:
        nvs = []
        for v in f.verts:
            nv = vmap.get(v)
            if nv is None:
                nv = bm.verts.new(v.co.copy())
                ndv = nv[dl]
                for k, w in v[dl].items():
                    ndv[k] = w
                nv.normal = v.normal.copy()
                vmap[v] = nv
            nvs.append(nv)
        nf = bm.faces.new(nvs)
        nf.material_index = mfun(f)
        nf.smooth = True
        new_faces.append(nf)

    for v, nv in vmap.items():
        p = v.co + v.normal * dfun(v)
        if post:
            p = post(v, p)
        nv.co = p

    # Guarantee clearance. A pure normal push self-intersects at the mannequin's
    # creases, so the skin pokes through the shell as tan streaks. Here every
    # shell vertex is pushed OUT until it sits at least `d` above the nearest
    # body vertex's own surface plane — outward only, never inward, so the
    # garment can only ever grow, never sink into the body.
    if BODY_KDTREE is not None and len(vmap) > 8:
        for v, nv in vmap.items():
            d = dfun(v)
            _, bi, dist = BODY_KDTREE.find(nv.co)
            bv = BODY_VERTS[bi]
            along = (nv.co - bv.co).dot(bv.normal)
            if along < d:
                nv.co = nv.co + bv.normal * (d - along)

    rim_faces = []
    if USE_RIM:
        ecount = {}
        for f in faces:
            for e in f.edges:
                ecount[e] = ecount.get(e, 0) + 1
        for f in faces:
            for loop in f.loops:
                if ecount.get(loop.edge) != 1:
                    continue
                a = loop.vert
                b = loop.link_loop_next.vert
                av, bv = vmap.get(a), vmap.get(b)
                if av is None or bv is None:
                    continue
                if (av.co - a.co).length < 1e-6 or (bv.co - b.co).length < 1e-6:
                    continue
                try:
                    rf = bm.faces.new((av, bv, b, a))
                except ValueError:
                    continue
                rf.material_index = f.material_index
                rf.smooth = True
                rim_faces.append(rf)
        vol = 0.0
        for f in new_faces + rim_faces + faces:
            vs = [v.co for v in f.verts]
            for i in range(1, len(vs) - 1):
                vol += vs[0].dot(vs[i].cross(vs[i + 1])) / 6.0
        if vol < 0:
            print("  !! %s signed volume %.6f -> flipping rims" % (name, vol))
            bmesh.ops.reverse_faces(bm, faces=rim_faces)
    print("BUILD %-7s dup_faces=%4d dup_verts=%4d rim=%3d" % (name, len(new_faces), len(vmap), len(rim_faces)))
    report[name] = dict(faces=len(faces), dup_faces=len(new_faces), dup_verts=len(vmap), rim=len(rim_faces))

# ---------------------------------------------------------------------------- 4. eyes
HEAD_IDX = GIDX["Head"]
for loc, nor, sx in eye_specs:
    right = Vector((0, 0, 1)).cross(nor)
    right = right.normalized() if right.length > 1e-6 else Vector((1, 0, 0))
    up2 = nor.cross(right).normalized()
    center = loc - nor * 0.0080
    radii = (0.0190, 0.0105, 0.0105)
    try:
        res = bmesh.ops.create_icosphere(bm, subdivisions=2, radius=1.0, matrix=Matrix())
    except TypeError:
        res = bmesh.ops.create_icosphere(bm, subdivisions=2, diameter=1.0, matrix=Matrix())
    evs = res["verts"]
    for v in evs:
        u, w, t = v.co.x, v.co.y, v.co.z
        v.co = center + right * (radii[0] * u) + nor * (radii[1] * w) + up2 * (radii[2] * t)
        v[dl][HEAD_IDX] = 1.0
        v.normal = nor.copy()
    efaces = set(f for v in evs for f in v.link_faces)
    for f in efaces:
        f.material_index = SLOT["K_Eyes"]
        f.smooth = True
    print("EYE faces=%d verts=%d" % (len(efaces), len(evs)))

# ---------------------------------------------------------------------------- 5. collar ring
def add_collar():
    zv = [(v.co, v) for v in bm.verts
          if GNAME(v) == "neck_01" and 1.495 <= v.co.z <= 1.575 and abs(v.co.x) < 0.085]
    if len(zv) < 8:
        print("COLLAR: not enough neck verts (%d) - skipped" % len(zv))
        return
    cy = sum(c.y for c, _ in zv) / len(zv)
    rx = max(abs(c.x) for c, _ in zv)
    ry = max(abs(c.y - cy) for c, _ in zv)
    print("COLLAR neck n=%d cy=%.4f rx=%.4f ry=%.4f" % (len(zv), cy, rx, ry))
    N = 20
    z0, z1 = C["collar"]["z0"], C["collar"]["z1"]
    dr = C["collar"]["r"]
    outer, inner = [], []
    for i in range(N):
        th = 2 * math.pi * i / N
        ct, st = math.cos(th), math.sin(th)
        p0 = Vector((ct * (rx + dr), cy + st * (ry + dr), z0))
        p1 = Vector((ct * (rx + dr), cy + st * (ry + dr), z1))
        a = bm.verts.new(p0)
        b = bm.verts.new(p1)
        # weights + nearest real surface vertex
        mid = (p0 + p1) * 0.5
        nb = min(zv, key=lambda t: (t[0] - mid).length)[1]
        for vv in (a, b):
            ndv = vv[dl]
            for k, w in nb[dl].items():
                ndv[k] = w
            vv.normal = Vector((ct, st, 0)).normalized()
        outer.append((a, b))
    for i in range(N):
        a0, a1 = outer[i]
        b0, b1 = outer[(i + 1) % N]
        f1 = bm.faces.new((a0, b0, b1, a1))
        f1.material_index = SLOT["K_Trim"]
        f1.smooth = True
    # close top and bottom with rims back onto the neck axis
    top, bot = [], []
    for i in range(N):
        th = 2 * math.pi * i / N
        ct, st = math.cos(th), math.sin(th)
        for zz, acc in ((z0, bot), (z1, top)):
            p = Vector((ct * (rx * 0.55), cy + st * (ry * 0.55), zz))
            v = bm.verts.new(p)
            nb = min(zv, key=lambda t: (t[0] - p).length)[1]
            ndv = v[dl]
            for k, w in nb[dl].items():
                ndv[k] = w
            v.normal = Vector((-ct, -st, 0)).normalized()
            acc.append(v)
    for i in range(N):
        j = (i + 1) % N
        f2 = bm.faces.new((outer[i][1], outer[j][1], top[j], top[i]))
        f2.material_index = SLOT["K_Trim"]
        f3 = bm.faces.new((outer[i][0], outer[j][0], bot[j], bot[i]))
        f3.material_index = SLOT["K_Trim"]
    print("COLLAR built: %d quads + %d rim quads" % (N, 2 * N))


if "--nocollar" not in argv:
    add_collar()

# ---------------------------------------------------------------------------- 6. write back
bm.normal_update()
bm.to_mesh(me)
bm.free()
me.update()
print("me.validate changed:", me.validate(verbose=False))

# ---------------------------------------------------------------------------- 7. audit
vert_in_face = [False] * len(me.vertices)
for p in me.polygons:
    for i in p.vertices:
        vert_in_face[i] = True
unweighted = sum(1 for v in me.vertices if not v.groups or all(g.weight <= 0.0 for g in v.groups))
ngon = sum(1 for p in me.polygons if len(p.vertices) > 4)
tris = sum(len(p.vertices) - 2 for p in me.polygons)
xs = [v.co.x for v in me.vertices]; ys = [v.co.y for v in me.vertices]; zs = [v.co.z for v in me.vertices]
matcount = {}
for p in me.polygons:
    nm = me.materials[p.material_index].name
    matcount[nm] = matcount.get(nm, 0) + 1

# front coverage map: which material is the first thing a viewer sees
bpy.context.view_layer.update()
MATC = {0: "S", 1: "J", 2: "T", 3: "H", 4: "K", 5: "B", 6: "A", 7: "E"}
cmap = []
for k in range(184):
    z = 1.83 - 0.01 * k
    row = ""
    for i in range(45):
        x = -0.22 + 0.01 * i
        hit, loc, nor, idx = ob.ray_cast(Vector((x, -1.2, z)), Vector((0, 1, 0)), distance=3.0)
        row += MATC.get(me.polygons[idx].material_index, "?") if hit else "."
    cmap.append("  z=%.2f %s" % (z, row))
if not NO_COLOR:
    print("=== FRONT COVERAGE MAP ===")
    print("         " + "".join("%d" % (i % 10) for i in range(45)))
    for r in cmap:
        print(r)

metrics = dict(
    tag=TAG,
    bones=len(arm.data.bones), actions=len(bpy.data.actions),
    verts=len(me.vertices), polys=len(me.polygons), tris=tris, ngons=ngon,
    loose_vertices=sum(1 for b in vert_in_face if not b),
    unweighted_vertices=unweighted,
    materials=[m.name for m in me.materials], faces_per_material=matcount,
    bounds=dict(x=[round(min(xs), 4), round(max(xs), 4)],
                y=[round(min(ys), 4), round(max(ys), 4)],
                z=[round(min(zs), 4), round(max(zs), 4)]),
    objects=[(o.type, o.name) for o in bpy.data.objects],
    images=len(bpy.data.images), textures=len(bpy.data.textures),
    vertex_colors=len(me.color_attributes) if hasattr(me, "color_attributes") else -1,
    parts=report,
)
print("=== AUDIT ===")
for k, v in metrics.items():
    if k != "parts":
        print("  %-20s %s" % (k, v))

# ---------------------------------------------------------------------------- 8. export
bpy.ops.wm.save_as_mainfile(filepath=BLEND_OUT)
print("SAVED", BLEND_OUT)
want = dict(
    filepath=GLB_OUT, export_format='GLB', use_selection=False,
    export_animations=True, export_skins=True, export_yup=True,
    export_animation_mode='ACTIONS', export_apply=False,
    export_vertex_color='NONE', export_attributes=False,
    export_morph=False, export_cameras=False, export_lights=False,
    export_bake_animation=False, export_optimize_animation_size=False,
    export_frame_range=False, export_force_sampling=True,
    export_nla_strips=False, export_anim_single_armature=True,
    export_reset_pose_bones=True, export_materials='EXPORT',
    export_image_format='NONE', export_extras=False,
)
props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
kwargs = {k: v for k, v in want.items() if k == 'filepath' or k in props}
bpy.ops.export_scene.gltf(**kwargs)
print("EXPORTED", GLB_OUT, os.path.getsize(GLB_OUT))
with open(JSON_OUT, "w") as fh:
    json.dump(metrics, fh, indent=2)
