"""Render the baked clips on the UAL mannequin so the retarget can be eyeballed.

  blender.exe --background --factory-startup --python harness/ual/04_render.py

Imports UAL2 (mesh + armature), then imports the baked GLB purely for its
actions and binds those actions to the UAL armature (bone names match).
Writes side-view PNGs into harness/ual/out/render2/.
"""
import bpy
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
UAL = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
BAKED = os.path.join(HERE, "out", "ual-locomotion.glb")
RD = os.path.join(HERE, "out", "render2")
os.makedirs(RD, exist_ok=True)
FPS = 30


def log(*a):
    print("[RENDER]", *a)
    sys.stdout.flush()


bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = FPS

# --- UAL character -----------------------------------------------------------
bpy.ops.import_scene.gltf(filepath=UAL)
arm = None
mesh = None
for o in bpy.data.objects:
    if o.type == 'ARMATURE':
        arm = o
    elif o.type == 'MESH' and o.name == 'Mannequin':
        mesh = o
log("armature", arm.name, "mesh", mesh.name if mesh else None)

# clean the imported 43 actions so only the baked ones remain
for a in list(bpy.data.actions):
    bpy.data.actions.remove(a)

# --- baked actions only ------------------------------------------------------
bpy.ops.import_scene.gltf(filepath=BAKED)
for o in list(bpy.data.objects):
    if o is not arm and o.name != (mesh.name if mesh else ""):
        bpy.data.objects.remove(o, do_unlink=True)
acts = {a.name: a for a in bpy.data.actions}
for a in acts.values():
    a.use_fake_user = True
log("baked actions:", list(acts))

# --- camera / light / floor --------------------------------------------------
w = bpy.data.worlds.new("W")
w.use_nodes = True
w.node_tree.nodes["Background"].inputs[0].default_value = (0.16, 0.17, 0.23, 1)
w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
sc.world = w

ld = bpy.data.lights.new("Key", 'SUN')
ld.energy = 4.0
lo = bpy.data.objects.new("Key", ld)
lo.rotation_euler = (math.radians(52), math.radians(8), math.radians(40))
sc.collection.objects.link(lo)

cd = bpy.data.cameras.new("Cam")
cd.lens = 50
co = bpy.data.objects.new("Cam", cd)
co.location = (5.2, 0.0, 1.05)
co.rotation_euler = (math.radians(90), 0, math.radians(90))
sc.collection.objects.link(co)
sc.camera = co

bpy.ops.mesh.primitive_plane_add(size=14, location=(0, 0, 0))
floor = bpy.context.active_object
fm = bpy.data.materials.new("Floor")
fm.use_nodes = True
fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.30, 0.32, 0.40, 1)
floor.data.materials.append(fm)

sc.render.engine = 'CYCLES'
sc.cycles.samples = 32
sc.cycles.device = 'CPU'
sc.render.resolution_x = 300
sc.render.resolution_y = 420
sc.render.resolution_percentage = 100
sc.view_settings.view_transform = 'Standard'

arm.animation_data_create()


def render_clip(act, tag, n):
    arm.animation_data.action = act
    try:
        slots = list(act.slots)
        if slots:
            arm.animation_data.action_slot = slots[0]
    except Exception:
        pass
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    span = max(1, f1 - f0)
    for i in range(n):
        f = f0 + int(round(span * i / n))
        sc.frame_set(f)
        sc.render.filepath = os.path.join(RD, f"{tag}_{i:02d}_f{f:03d}.png")
        bpy.ops.render.render(write_still=True)
        log("rendered", sc.render.filepath)


if "Run_Loop" in acts:
    render_clip(acts["Run_Loop"], "run", 8)
if "Jog_Loop" in acts:
    render_clip(acts["Jog_Loop"], "jog", 6)
log("DONE")
