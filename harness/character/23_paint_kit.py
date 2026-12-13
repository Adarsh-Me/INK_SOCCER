"""
UAL2 footballer v5 — PAINT the kit onto the mannequin instead of shelling it.

Why: the v1..v4 garment shells are built by duplicating body faces per region.
The region classifier leaves boundary faces out, so every shell is full of small
holes — a "garments only" render shows the background through the chest, the
shoulders, the waist and the shorts. In game those holes read as tan seams.

This art style is flat-shaded and low-poly, so fabric does not need thickness.
Instead: bisect the body on the hem planes (which gives clean cut circles, not a
staircase), then paint each face with the right material in place. The body IS
the character: no shells, therefore no holes, no poke-through, no z-fighting,
and the skin weights stay exactly as the mannequin's.

Hair is still a real cap (the top of the skull is convex and closed) and the eyes
are two small patches, both parented into the same skinned mesh.

    blender --background --factory-startup --python 23_paint_kit.py -- [--tag v5]
"""
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
OUT = os.path.join(ROOT, "harness", "character", "out")
SRC = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
TAG = argv[argv.index("--tag") + 1] if "--tag" in argv else "v5"

# ---------------------------------------------------------------- hem heights
HEM_BOOT = 0.155     # boot cuff
HEM_SOCK = 0.500     # just below the knee
HEM_KNEE = 0.640     # bare knee starts
HEM_SHORTS = 0.760   # shorts hem, mid-thigh
HEM_WAIST = 1.000    # jersey hem, sits over the shorts waistband
HEM_COLLAR = 1.545   # jersey collar
HEM_HAIR = 1.690     # hairline
SLEEVE_X = 0.440     # sleeve ends above the elbow

SLOTS = ["K_Skin", "K_Jersey", "K_Trim", "K_Shorts", "K_Socks", "K_Boots", "K_Hair", "K_Eyes"]
SRGB = {"K_Skin": "D9A173", "K_Jersey": "2F6FD0", "K_Trim": "F2F2F2", "K_Shorts": "1B2A48",
        "K_Socks": "F5F5F5", "K_Boots": "141018", "K_Hair": "241A2E", "K_Eyes": "141018"}
SLOT = {n: i for i, n in enumerate(SLOTS)}

bpy.ops.import_scene.gltf(filepath=SRC)
arm = bpy.data.objects["Armature"]
body = bpy.data.objects["Mannequin"]
for o in list(bpy.data.objects):
    if o not in (arm, body):
        bpy.data.objects.remove(o, do_unlink=True)

me = body.data
vg_name = {vg.index: vg.name for vg in body.vertex_groups}


def s2lin(hexstr):
    def ch(v):
        v = v / 255.0
        return v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4
    h = int(hexstr, 16)
    return (ch((h >> 16) & 255), ch((h >> 8) & 255), ch(h & 255), 1.0)


me.materials.clear()
for name in SLOTS:
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes.get("Principled BSDF")
    b.inputs["Base Color"].default_value = s2lin(SRGB[name])
    b.inputs["Roughness"].default_value = 0.78
    b.inputs["Metallic"].default_value = 0.0
    m.diffuse_color = s2lin(SRGB[name])
    me.materials.append(m)

# ---------------------------------------------------------------- clean hems
bm = bmesh.new()
bm.from_mesh(me)


def bisect(co, no):
    res = bmesh.ops.bisect_plane(bm, geom=bm.verts[:] + bm.edges[:] + bm.faces[:],
                                 plane_co=Vector(co), plane_no=Vector(no), clear_inner=False,
                                 clear_outer=False)
    return len(res.get("geom_cut", []))


for z in (HEM_BOOT, HEM_SOCK, HEM_KNEE, HEM_SHORTS, HEM_WAIST, HEM_COLLAR, HEM_HAIR):
    print("BISECT z=%.3f -> %d cuts" % (z, bisect((0, 0, z), (0, 0, 1))))
for x in (-SLEEVE_X, SLEEVE_X):
    print("BISECT x=%.3f -> %d cuts" % (x, bisect((x, 0, 0), (1, 0, 0))))

bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()
bm.verts.index_update()
bm.normal_update()

dl = bm.verts.layers.deform.verify()


def dom_group(v):
    """Dominant bone name of a vertex (works for the bisect-created verts too:
    they interpolate the deform layer of the edge they were cut from)."""
    best, bw = None, 0.0
    for k, w in v[dl].items():
        if w > bw:
            bw, best = w, vg_name.get(k)
    if best:
        return best
    return None


# bone -> body part, then a z rule inside the part. Explicit is better than a
# cascade: the previous version fell through to "jersey" and painted the hands.
PART = {}
for n in ("foot_l", "foot_r", "ball_l", "ball_r", "ball_leaf_l", "ball_leaf_r"):
    PART[n] = "foot"
for n in ("calf_l", "calf_r"):
    PART[n] = "calf"
for n in ("thigh_l", "thigh_r"):
    PART[n] = "thigh"
for n in ("pelvis",):
    PART[n] = "pelvis"
for n in ("spine_01", "spine_02", "spine_03", "clavicle_l", "clavicle_r"):
    PART[n] = "torso"
for n in ("upperarm_l", "upperarm_r"):
    PART[n] = "arm_upper"
for n in ("lowerarm_l", "lowerarm_r"):
    PART[n] = "arm_lower"
for n in ("Head",):
    PART[n] = "head"
for n in ("neck_01",):
    PART[n] = "neck"
for n in ("hand_l", "hand_r", "index_01_l", "index_02_l", "index_03_l", "index_04_leaf_l",
          "middle_01_l", "middle_02_l", "middle_03_l", "middle_04_leaf_l",
          "pinky_01_l", "pinky_02_l", "pinky_03_l", "pinky_04_leaf_l",
          "ring_01_l", "ring_02_l", "ring_03_l", "ring_04_leaf_l",
          "thumb_01_l", "thumb_02_l", "thumb_03_l", "thumb_04_leaf_l",
          "hand_r", "index_01_r", "index_02_r", "index_03_r", "index_04_leaf_r",
          "middle_01_r", "middle_02_r", "middle_03_r", "middle_04_leaf_r",
          "pinky_01_r", "pinky_02_r", "pinky_03_r", "pinky_04_leaf_r",
          "ring_01_r", "ring_02_r", "ring_03_r", "ring_04_leaf_r",
          "thumb_01_r", "thumb_02_r", "thumb_03_r", "thumb_04_leaf_r"):
    PART[n] = "hand"


def paint(c, bones):
    parts = {PART[b] for b in bones if b in PART}
    z = c.z
    if "foot" in parts:
        return SLOT["K_Boots"]
    if "hand" in parts:
        return SLOT["K_Skin"]
    if "head" in parts:
        return SLOT["K_Hair"] if z >= HEM_HAIR else SLOT["K_Skin"]
    if "neck" in parts:
        return SLOT["K_Skin"]
    if "arm_lower" in parts:
        return SLOT["K_Skin"]
    if "arm_upper" in parts:
        return SLOT["K_Jersey"] if abs(c.x) <= SLEEVE_X + 1e-4 else SLOT["K_Skin"]
    if "calf" in parts:
        if z < HEM_SOCK:
            return SLOT["K_Socks"]
        return SLOT["K_Skin"]
    if "thigh" in parts:
        return SLOT["K_Shorts"] if z >= HEM_SHORTS else SLOT["K_Skin"]
    if "pelvis" in parts:
        return SLOT["K_Shorts"]
    if "torso" in parts:
        return SLOT["K_Jersey"] if z >= HEM_WAIST else SLOT["K_Shorts"]
    return SLOT["K_Skin"]

# thigh rule needs care: shorts run HEM_SHORTS..HEM_WAIST, bare leg below HEM_SHORTS
# --- debug: is the deform layer readable at all?
_empty = sum(1 for v in bm.verts if len(v[dl]) == 0)
_dist = {}
for v in bm.verts:
    g = dom_group(v)
    _dist[g] = _dist.get(g, 0) + 1
print("DEFORM empty verts:", _empty, "of", len(bm.verts))
print("DOMINANT sample:", sorted([(k, n) for k, n in _dist.items() if k], key=lambda t: -t[1])[:14])
print("UNDOMINATED:", _dist.get(None, 0))

_unmapped = {}
for f in bm.faces:
    for v in f.verts:
        g = dom_group(v)
        if g and g not in PART:
            _unmapped[g] = _unmapped.get(g, 0) + 1
print("UNMAPPED bones:", sorted(_unmapped.items(), key=lambda t: -t[1])[:10])
_sample = []
for f in bm.faces:
    c = f.calc_center_median()
    if 1.05 < c.z < 1.45 and abs(c.x) < 0.2 and len(_sample) < 6:
        bs = {dom_group(v) for v in f.verts}
        _sample.append((round(c.z, 2), round(c.x, 2), sorted(bs), [PART.get(b, "?") for b in bs]))
print("TORSO SAMPLE:", _sample)

_sample2 = []
counts = {n: 0 for n in SLOTS}
for f in bm.faces:
    c = f.calc_center_median()
    bones = set()
    for v in f.verts:
        g = dom_group(v)
        if g:
            bones.add(g)
    if len(_sample2) < 4000:
        _sample2.append((frozenset(PART.get(b, "?") for b in bones), round(c.z, 2)))
    idx = paint(c, bones)
    # below the shorts hem everything is bare leg until the sock
    if idx == SLOT["K_Shorts"] and c.z < HEM_SHORTS:
        idx = SLOT["K_Skin"]
    f.material_index = idx
    f.smooth = True
    counts[SLOTS[idx]] += 1

bm.to_mesh(me)
bm.free()
me.update()
print("PAINT counts:", counts)
_bk = {}
for parts, z in _sample2:
    k = ",".join(sorted(parts)) or "<none>"
    _bk[k] = _bk.get(k, 0) + 1
print("PART histogram:", sorted(_bk.items(), key=lambda t: -t[1])[:10])
print("empty-part faces:", _bk.get("<none>", 0), "of", len(_sample2))

# ---------------------------------------------------------------- hair cap (closed region)
bm = bmesh.new()
bm.from_mesh(me)
bm.verts.ensure_lookup_table()
bm.faces.ensure_lookup_table()
hair_faces = [f for f in bm.faces if f.material_index == SLOT["K_Hair"]]
hv = {v for f in hair_faces for v in f.verts}
for v in hv:
    v.co += v.normal * 0.012
print("HAIR cap raised:", len(hv), "verts over", len(hair_faces), "faces")
bm.to_mesh(me)
bm.free()
me.update()

# ---------------------------------------------------------------- eyes
def add_eyes():
    made = []
    for sx in (-1, 1):
        hit, loc, nor, idx = body.ray_cast(Vector((sx * 0.038, -1.2, 1.755)), Vector((0, 1, 0)), distance=3.0)
        if not hit:
            continue
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.016,
                                             location=(loc.x, loc.y - 0.003, loc.z))
        e = bpy.context.object
        e.scale = (1.0, 0.4, 0.7)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        e.data.materials.clear()
        e.data.materials.append(me.materials[SLOT["K_Eyes"]])
        for p in e.data.polygons:
            p.material_index = 0
        e.vertex_groups.new(name="Head").add(list(range(len(e.data.vertices))), 1.0, 'REPLACE')
        made.append(e)
    return made


eyes = add_eyes()
if eyes:
    bpy.ops.object.select_all(action='DESELECT')
    for e in eyes:
        e.select_set(True)
    body.select_set(True)
    bpy.context.view_layer.objects.active = body
    bpy.ops.object.join()

# ---------------------------------------------------------------- audit + export
me = body.data
tris = sum(len(p.vertices) - 2 for p in me.polygons)
unweighted = sum(1 for v in me.vertices if not any(g.weight > 0 for g in v.groups))
ngon = sum(1 for p in me.polygons if len(p.vertices) > 4)
matcount = {}
for p in me.polygons:
    n = me.materials[p.material_index].name
    matcount[n] = matcount.get(n, 0) + 1
zs = [v.co.z for v in me.vertices]
xs = [v.co.x for v in me.vertices]
metrics = dict(tag=TAG, bones=len(arm.data.bones), actions=len(bpy.data.actions),
               verts=len(me.vertices), tris=tris, ngons=ngon, unweighted=unweighted,
               materials=[m.name for m in me.materials], faces_per_material=matcount,
               bounds=dict(x=[round(min(xs), 4), round(max(xs), 4)],
                           z=[round(min(zs), 4), round(max(zs), 4)]))
print("=== AUDIT ===")
for k, v in metrics.items():
    print("  %-18s %s" % (k, v))

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, TAG + ".blend"))
want = dict(
    filepath=os.path.join(OUT, TAG + ".glb"), export_format='GLB', use_selection=False,
    export_animations=True, export_skins=True, export_yup=True,
    export_animation_mode='ACTIONS', export_apply=False,
    export_vertex_color='NONE', export_attributes=False, export_morph=False,
    export_cameras=False, export_lights=False, export_bake_animation=False,
    export_optimize_animation_size=False, export_frame_range=False,
    export_force_sampling=True, export_nla_strips=False, export_anim_single_armature=True,
    export_reset_pose_bones=True, export_materials='EXPORT', export_image_format='NONE',
    export_extras=False,
)
props = set(bpy.ops.export_scene.gltf.get_rna_type().properties.keys())
bpy.ops.export_scene.gltf(**{k: v for k, v in want.items() if k == 'filepath' or k in props})
print("EXPORTED", want["filepath"], os.path.getsize(want["filepath"]))
with open(os.path.join(OUT, "metrics-%s.json" % TAG), "w") as fh:
    json.dump(metrics, fh, indent=2)
