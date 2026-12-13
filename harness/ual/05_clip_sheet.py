"""Render contact strips for library clips straight from the UAL2 GLB.

  blender.exe --background --factory-startup --python harness/ual/05_clip_sheet.py -- OverhandThrow,Hit_Knockback

No game code involved: this is the raw clip so the rig can be checked against
what the library actually authored. Writes out/clips/<clip>_<i>_f<frame>.png.
"""
import bpy
import math
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
UAL = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
OUT = os.path.join(HERE, "out", "clips")
os.makedirs(OUT, exist_ok=True)

argv = sys.argv
clips = ["OverhandThrow", "Hit_Knockback", "LayToIdle", "NinjaJump_Start",
         "NinjaJump_Idle_Loop", "NinjaJump_Land", "Idle_No_Loop",
         "Slide_Start", "Slide_Loop", "Slide_Exit"]
if "--" in argv:
    rest = argv[argv.index("--") + 1:]
    if rest:
        clips = [c for c in rest[0].split(",") if c]

NCOL = int(os.environ.get('CLIP_COLS', '6'))

bpy.ops.wm.read_factory_settings(use_empty=True)
sc = bpy.context.scene
sc.render.fps = 30

bpy.ops.import_scene.gltf(filepath=UAL)
arm = None
for o in bpy.data.objects:
    if o.type == 'ARMATURE':
        arm = o
print("[CLIPS] armature", arm.name, "actions", len(bpy.data.actions))

# lighting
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
co.location = (-5.2, 0.0, 1.05)     # look from the character's right side
co.rotation_euler = (math.radians(90), 0, math.radians(-90))
sc.collection.objects.link(co)
sc.camera = co

bpy.ops.mesh.primitive_plane_add(size=14, location=(0, 0, 0))
floor = bpy.context.active_object
fm = bpy.data.materials.new("Floor")
fm.use_nodes = True
fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.30, 0.32, 0.40, 1)
floor.data.materials.append(fm)

sc.render.engine = 'CYCLES'
sc.cycles.samples = 20
sc.cycles.device = 'CPU'
sc.render.resolution_x = 260
sc.render.resolution_y = 360
sc.render.resolution_percentage = 100
sc.view_settings.view_transform = 'Standard'

arm.animation_data_create()
acts = {a.name: a for a in bpy.data.actions}
for name in clips:
    act = acts.get(name)
    if not act:
        print("[CLIPS] MISSING", name)
        continue
    arm.animation_data.action = act
    try:
        slots = list(act.slots)
        if slots:
            arm.animation_data.action_slot = slots[0]
    except Exception:
        pass
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    span = max(1, f1 - f0)
    for i in range(NCOL):
        f = f0 + int(round(span * i / NCOL))
        sc.frame_set(f)
        sc.render.filepath = os.path.join(OUT, f"{name}_{i}_f{f:03d}.png")
        bpy.ops.render.render(write_still=True)
    print(f"[CLIPS] {name} frames {f0}..{f1}")
print("[CLIPS] DONE")
