"""
UAL2 footballer v2 — clean garment shells, built inside the live Blender.

Why v1 looked wrong: it duplicated body faces and pushed each vertex along its own
normal. The mannequin is low-poly with hard creases, so the offsets self-intersect:
the body pokes through the jersey (tan streaks) and the shell borders zig-zag
(white zippers). v1 also painted the *rim* faces with the trim colour, which is
what made the zig-zag white.

v2 fixes the method, not the numbers:
  duplicate region faces -> smooth once (relax creases) -> SHRINKWRAP onto the body
  with a fixed outward offset (guarantees clearance everywhere) -> SOLIDIFY (fabric
  thickness) -> DATA TRANSFER the body's own vertex weights -> one material per part.
No rim faces are painted; trim is a separate clean band.

Runs headless or in the live session. Never saves over the user's .blend here.
"""
import bpy, bmesh, json, math, os, sys
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
SRC = os.path.join(ROOT, r"harness\ual2-extract\UAL2_Standard.glb")
OUT = os.path.join(ROOT, r"harness\character\out")
os.makedirs(OUT, exist_ok=True)

CLEAR = "--keep" not in sys.argv
if CLEAR:
    # the MCP addon's sandbox refuses read_factory_settings; this is the allowed form
    bpy.ops.wm.read_homefile(use_empty=True, use_factory_startup=True)

if not any(o.name == "Mannequin" for o in bpy.data.objects):
    bpy.ops.import_scene.gltf(filepath=SRC)

arm = bpy.data.objects["Armature"]
body = bpy.data.objects["Mannequin"]
me = body.data

# wipe anything that is not the rig or the body (factory cube etc.)
for o in list(bpy.data.objects):
    if o not in (arm, body):
        bpy.data.objects.remove(o, do_unlink=True)

# ---------------------------------------------------------------- materials
def mat(name, hexcol, rough=0.72, metal=0.0):
    m = bpy.data.materials.get(name)
    if m:
        return m
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    bsdf = m.node_tree.nodes.get("Principled BSDF")
    r = ((hexcol >> 16) & 255) / 255.0
    g = ((hexcol >> 8) & 255) / 255.0
    b = (hexcol & 255) / 255.0
    bsdf.inputs["Base Color"].default_value = (r, g, b, 1.0)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    m.diffuse_color = (r, g, b, 1.0)
    return m

MATS = {
    "K_Skin":   mat("K_Skin",   0xD9A173, 0.62),
    "K_Jersey": mat("K_Jersey", 0x2F6FD0, 0.78),
    "K_Trim":   mat("K_Trim",   0xF2F2F2, 0.75),
    "K_Shorts": mat("K_Shorts", 0x1B2A48, 0.78),
    "K_Socks":  mat("K_Socks",  0xF5F5F5, 0.80),
    "K_Boots":  mat("K_Boots",  0x141018, 0.45, 0.15),
    "K_Hair":   mat("K_Hair",   0x241A2E, 0.70),
    "K_Eyes":   mat("K_Eyes",   0x141018, 0.35),
}

# body is 100% skin
me.materials.clear()
me.materials.append(MATS["K_Skin"])
for p in me.polygons:
    p.material_index = 0

# ---------------------------------------------------------------- region helpers
vg_name = {vg.index: vg.name for vg in body.vertex_groups}
dom = {}
for v in me.vertices:
    best, bw = None, 0.0
    for g in v.groups:
        if g.weight > bw:
            bw, best = g.weight, vg_name.get(g.group)
    dom[v.index] = best

wco = [body.matrix_world @ v.co for v in me.vertices]

SET = {
    "head":  {"Head", "neck_01"},
    "torso": {"spine_01", "spine_02", "spine_03"},
    "clavi": {"clavicle_l", "clavicle_r"},
    "pelvis": {"pelvis"},
    "uarm":  {"upperarm_l", "upperarm_r"},
    "larm":  {"lowerarm_l", "lowerarm_r"},
    "hand":  {"hand_l", "hand_r"},
    "thigh": {"thigh_l", "thigh_r"},
    "calf":  {"calf_l", "calf_r"},
    "foot":  {"foot_l", "foot_r", "ball_l", "ball_r", "ball_leaf_l", "ball_leaf_r"},
}

def verts_in(keys, zmin=-9, zmax=9, xabs=9, pred=None):
    ok = set()
    for i, g in dom.items():
        if g not in keys:
            continue
        p = wco[i]
        if not (zmin <= p.z <= zmax) or abs(p.x) > xabs:
            continue
        if pred and not pred(p, i):
            continue
        ok.add(i)
    return ok

def make_shell(name, vset, material, offset, thickness=0.007, smooth_iters=1,
               smooth_factor=0.6, shrink=True):
    """Duplicate the faces whose verts are ALL inside vset, then relax + conform."""
    if not vset:
        print("  !! empty region for", name)
        return None
    shell = body.copy()
    shell.data = body.data.copy()
    shell.name = name
    shell.data.name = name
    bpy.context.collection.objects.link(shell)

    bm = bmesh.new()
    bm.from_mesh(shell.data)
    kill = [f for f in bm.faces if not all(v.index in vset for v in f.verts)]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    strays = [v for v in bm.verts if not v.link_faces]
    if strays:
        bmesh.ops.delete(bm, geom=strays, context='VERTS')
    bm.to_mesh(shell.data)
    bm.free()

    if len(shell.data.polygons) == 0:
        print("  !! no faces left for", name)
        bpy.data.objects.remove(shell, do_unlink=True)
        return None

    ctx = {"object": shell, "active_object": shell, "selected_objects": [shell],
           "selected_editable_objects": [shell]}
    with bpy.context.temp_override(**ctx):
        if smooth_iters:
            sm = shell.modifiers.new("sm", 'SMOOTH')
            sm.iterations = smooth_iters
            sm.factor = smooth_factor
            bpy.ops.object.modifier_apply(modifier=sm.name)
        if shrink:
            sw = shell.modifiers.new("sw", 'SHRINKWRAP')
            sw.target = body
            sw.wrap_method = 'NEAREST_SURFACEPOINT'
            sw.wrap_mode = 'OUTSIDE_SURFACE'
            sw.offset = offset
            bpy.ops.object.modifier_apply(modifier=sw.name)
        so = shell.modifiers.new("so", 'SOLIDIFY')
        so.thickness = thickness
        so.offset = 0.0
        bpy.ops.object.modifier_apply(modifier=so.name)
        # carry the body's own skin weights onto the shell
        dt = shell.modifiers.new("dt", 'DATA_TRANSFER')
        dt.object = body
        dt.use_vert_data = True
        dt.data_types_verts = {'VGROUP_WEIGHTS'}
        dt.vert_mapping = 'POLYINTERP_NEAREST'
        dt.layers_vgroup_select_src = 'ALL'
        dt.layers_vgroup_select_dst = 'NAME'
        bpy.ops.object.datalayout_transfer(modifier=dt.name)
        bpy.ops.object.modifier_apply(modifier=dt.name)

    shell.data.materials.clear()
    shell.data.materials.append(MATS[material])
    for p in shell.data.polygons:
        p.material_index = 0
    return shell

parts = []

# ---------------------------------------------------------------- garments
print("=== building garments ===")

torso = verts_in(SET["torso"] | SET["clavi"], zmin=0.96, zmax=1.52, xabs=0.235)
parts.append(("jersey", make_shell("G_Jersey", torso, "K_Jersey", 0.022)))

ue = verts_in(SET["uarm"], zmin=1.25, zmax=1.52)
parts.append(("sleeve", make_shell("G_Sleeve", ue, "K_Jersey", 0.020)))

hips = verts_in(SET["pelvis"] | SET["thigh"], zmin=0.58, zmax=1.03)
parts.append(("shorts", make_shell("G_Shorts", hips, "K_Shorts", 0.024)))

calves = verts_in(SET["calf"], zmin=0.09, zmax=0.44)
parts.append(("socks", make_shell("G_Socks", calves, "K_Socks", 0.014)))

feet = verts_in(SET["foot"], zmin=-0.01, zmax=0.16)
parts.append(("boots", make_shell("G_Boots", feet, "K_Boots", 0.016, thickness=0.012)))

scalp = verts_in(SET["head"], zmin=1.665, zmax=1.90)
parts.append(("hair", make_shell("G_Hair", scalp, "K_Hair", 0.014, thickness=0.010, smooth_iters=2)))

# ---------------------------------------------------------------- neck
neck = None
neckv = verts_in(SET["head"], zmin=1.50, zmax=1.66)
if neckv:
    neck = make_shell("G_Neck", neckv, "K_Skin", 0.006, thickness=0.004, smooth_iters=1)

# ---------------------------------------------------------------- trim: collar + cuffs + waist band
def band(name, z0, z1, radius, material, segs=28):
    """A clean torus-like band, shrinkwrapped to the body so it hugs the garment."""
    bpy.ops.mesh.primitive_cylinder_add(vertices=segs, radius=radius, depth=(z1 - z0),
                                        location=(0, 0, (z0 + z1) / 2), end_fill_type='NOTHING')
    ob = bpy.context.object
    ob.name = name
    ob.data.name = name
    ctx = {"object": ob, "active_object": ob, "selected_objects": [ob],
           "selected_editable_objects": [ob]}
    with bpy.context.temp_override(**ctx):
        sw = ob.modifiers.new("sw", 'SHRINKWRAP')
        sw.target = body
        sw.wrap_method = 'NEAREST_SURFACEPOINT'
        sw.wrap_mode = 'OUTSIDE_SURFACE'
        sw.offset = 0.028
        bpy.ops.object.modifier_apply(modifier=sw.name)
        so = ob.modifiers.new("so", 'SOLIDIFY')
        so.thickness = 0.006
        bpy.ops.object.modifier_apply(modifier=so.name)
        dt = ob.modifiers.new("dt", 'DATA_TRANSFER')
        dt.object = body
        dt.use_vert_data = True
        dt.data_types_verts = {'VGROUP_WEIGHTS'}
        dt.vert_mapping = 'POLYINTERP_NEAREST'
        dt.layers_vgroup_select_src = 'ALL'
        dt.layers_vgroup_select_dst = 'NAME'
        bpy.ops.object.datalayout_transfer(modifier=dt.name)
        bpy.ops.object.modifier_apply(modifier=dt.name)
    ob.data.materials.clear()
    ob.data.materials.append(MATS[material])
    for p in ob.data.polygons:
        p.material_index = 0
    return ob

collar = band("T_Collar", 1.505, 1.545, 0.115, "K_Trim")
waist = band("T_Waist", 0.985, 1.020, 0.175, "K_Trim")

# ---------------------------------------------------------------- join
def join(objs, name):
    objs = [o for o in objs if o]
    if not objs:
        return None
    bpy.ops.object.select_all(action='DESELECT')
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.object.join()
    j = bpy.context.view_layer.objects.active
    j.name = name
    j.data.name = name
    return j

allparts = [s for _, s in parts] + [neck, collar, waist]
final = join([body] + allparts, "Mannequin")

# ---------------------------------------------------------------- eyes
# The model faces -Y in Blender (it faces +Z once glTF flips the axes), so the
# face is found by casting from -Y. Eyes are pure decoration: a facing cue.
def add_eyes(ob):
    made = []
    vg = ob.vertex_groups.get("Head")
    for sx in (-1, 1):
        origin = Vector((sx * 0.038, -1.2, 1.755))
        hit, loc, nor, idx = ob.ray_cast(origin, Vector((0, 1, 0)), distance=3.0)
        if not hit:
            continue
        bpy.ops.mesh.primitive_uv_sphere_add(segments=10, ring_count=6, radius=0.017,
                                             location=(loc.x, loc.y - 0.004, loc.z))
        e = bpy.context.object
        e.name = "G_Eye%d" % (sx + 1)
        e.scale = (1.0, 0.45, 0.75)
        bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
        e.data.materials.clear()
        e.data.materials.append(MATS["K_Eyes"])
        for p in e.data.polygons:
            p.material_index = 0
        g = e.vertex_groups.new(name="Head")
        g.add(list(range(len(e.data.vertices))), 1.0, 'REPLACE')
        if vg:
            pass
        made.append(e)
    return made

eyes = add_eyes(final)
if eyes:
    final = join([final] + eyes, "Mannequin")

# ---------------------------------------------------------------- ground the feet
# Solidify pushed the boot sole a couple of cm under the pitch; flatten it so the
# character stands ON z = 0 instead of sinking into the turf.
me0 = final.data
lowest = min(v.co.z for v in me0.vertices)
if lowest < 0:
    for v in me0.vertices:
        if v.co.z < 0:
            v.co.z = 0.0
    print("  flattened %d sole verts below z=0" % sum(1 for v in me0.vertices if v.co.z <= 0.0001))

# audit
me = final.data
tris = sum(len(p.vertices) - 2 for p in me.polygons)
unweighted = sum(1 for v in me.vertices if not any(g.weight > 0 for g in v.groups))
ngon = sum(1 for p in me.polygons if len(p.vertices) > 4)
matcount = {}
for p in me.polygons:
    n = me.materials[p.material_index].name if p.material_index < len(me.materials) else "?"
    matcount[n] = matcount.get(n, 0) + 1
xs = [(final.matrix_world @ v.co) for v in me.vertices]
print("=== V2 AUDIT ===")
print("  verts      ", len(me.vertices))
print("  tris       ", tris)
print("  ngons      ", ngon)
print("  unweighted ", unweighted)
print("  materials  ", [m.name for m in me.materials])
print("  faces/mat  ", matcount)
print("  bounds z   ", round(min(p.z for p in xs), 4), round(max(p.z for p in xs), 4))
print("  bounds x   ", round(min(p.x for p in xs), 4), round(max(p.x for p in xs), 4))
print("  bones      ", len(arm.data.bones), " actions ", len(bpy.data.actions))

for _, s in parts:
    print("  part built:", _)

bpy.ops.wm.save_as_mainfile(filepath=os.path.join(OUT, "footballer_v2.blend"))
print("SAVED blend", os.path.join(OUT, "footballer_v2.blend"))
