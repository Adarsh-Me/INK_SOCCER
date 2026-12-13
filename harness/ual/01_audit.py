"""UAL2 + Mixamo asset audit (Blender 5.x action API).

Run headless:
  blender.exe --background --factory-startup --python harness/ual/01_audit.py

Reports only: rigs, bone proportions, clip inventory, and whether the root/pelvis
carries horizontal travel (root motion) per clip. Never writes an asset.
"""
import bpy
import sys
import math
from mathutils import Vector

UAL = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\harness\ual2-extract\UAL2_Standard.glb"
MIX = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\src\players\assets\mixamo-runner.glb"
FPS = 30

def log(*a):
    print("[AUDIT]", *a)
    sys.stdout.flush()

def wipe():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS
    bpy.context.scene.render.fps_base = 1.0

def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]

def armature_of(objs):
    for o in objs:
        if o.type == 'ARMATURE':
            return o
    return None

def action_fcurves(action):
    """Blender 5.x layered actions: layers -> strips -> channelbags -> fcurves."""
    out = []
    legacy = getattr(action, "fcurves", None)
    if legacy is not None:
        try:
            return list(legacy)
        except Exception:
            pass
    for layer in getattr(action, "layers", []):
        for strip in getattr(layer, "strips", []):
            bags = getattr(strip, "channelbags", None)
            if not bags:
                continue
            for cb in bags:
                out.extend(cb.fcurves)
    return out

def dump_rig(tag, path, mesh_filter=lambda n: True):
    wipe()
    objs = import_glb(path)
    arm = armature_of(objs)
    if not arm:
        log(tag, "NO ARMATURE"); return None
    log(f"===== {tag} =====")
    log("objects:", ", ".join(f"{o.name}({o.type})" for o in objs))
    log("bones:", len(arm.data.bones), " scale", tuple(round(v, 4) for v in arm.scale))
    for o in objs:
        if o.type == 'MESH' and mesh_filter(o.name):
            ws = [o.matrix_world @ Vector(c) for c in o.bound_box]
            mn = Vector((min(v.x for v in ws), min(v.y for v in ws), min(v.z for v in ws)))
            mx = Vector((max(v.x for v in ws), max(v.y for v in ws), max(v.z for v in ws)))
            log(f"  MESH {o.name}: size=({mx.x-mn.x:.3f},{mx.y-mn.y:.3f},{mx.z-mn.z:.3f}) "
                f"z=[{mn.z:.3f},{mx.z:.3f}]")
    return arm

def bone_tree(arm):
    for b in arm.data.bones:
        log(f"  {b.name:20s} parent={str(b.parent.name if b.parent else '-'):20s} len={b.length:.4f}")

def root_motion_report(arm, actions, root_names=("root", "pelvis")):
    log(f"  --- root motion ({arm.name}) ---")
    arm.animation_data_create()
    for a in actions:
        arm.animation_data.action = a
        try:
            slots = list(a.slots)
            if slots:
                arm.animation_data.action_slot = slots[0]
        except Exception:
            pass
        f0 = int(round(a.frame_range[0])); f1 = int(round(a.frame_range[1]))
        per = {}
        for f in range(f0, f1 + 1):
            bpy.context.scene.frame_set(f)
            bpy.context.view_layer.update()
            for rn in root_names:
                pb = arm.pose.bones.get(rn)
                if pb is None:
                    continue
                w = arm.matrix_world @ pb.matrix.translation
                per.setdefault(rn, []).append((f, w.copy()))
        for rn, pts in per.items():
            dx = max(p[1].x for p in pts) - min(p[1].x for p in pts)
            dy = max(p[1].y for p in pts) - min(p[1].y for p in pts)
            dz = max(p[1].z for p in pts) - min(p[1].z for p in pts)
            net = pts[-1][1] - pts[0][1]
            log(f"  RM {a.name[:26]:26s} {rn:7s} travel=({dx:.4f},{dy:.4f},{dz:.4f}) "
                f"horiz={math.hypot(dx, dy):.4f} net=({net.x:+.4f},{net.y:+.4f},{net.z:+.4f})")

arm_u = dump_rig("UAL2", UAL, lambda n: n == 'Mannequin')
if arm_u:
    log("  --- clip inventory ---")
    for a in sorted(bpy.data.actions, key=lambda x: x.name):
        fc = action_fcurves(a)
        fr = a.frame_range
        log(f"  {a.name:24s} frames {fr[0]:6.1f}..{fr[1]:6.1f} ({(fr[1]-fr[0])/FPS:.3f}s)  fcurves={len(fc)}")
    key = [a for a in bpy.data.actions if a.name in
           ("Idle_No_Loop", "Slide_Start", "Slide_Loop", "Slide_Exit", "Hit_Knockback",
            "LayToIdle", "OverhandThrow", "NinjaJump_Start", "NinjaJump_Idle_Loop",
            "NinjaJump_Land", "A_TPose")]
    root_motion_report(arm_u, key)

arm_m = dump_rig("MIXAMO", MIX, lambda n: False)
if arm_m:
    bone_tree(arm_m)
    log("  --- actions ---")
    for a in bpy.data.actions:
        log(f"  {a.name!r} frames {a.frame_range[0]:.1f}..{a.frame_range[1]:.1f} fcurves={len(action_fcurves(a))}")
    root_motion_report(arm_m, list(bpy.data.actions), root_names=("mixamorig5:Hips",))
    # leg length for any scale correction
    for n in ("mixamorig5:LeftUpLeg", "mixamorig5:LeftLeg", "mixamorig5:LeftFoot"):
        b = arm_m.data.bones.get(n)
        if b:
            log(f"  {n} len={b.length:.4f}")

log("DONE")
