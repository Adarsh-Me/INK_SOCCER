import bpy, os, sys, math
HERE = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\harness\ual"
UAL = os.path.abspath(os.path.join(HERE, "..", "ual2-extract", "UAL2_Standard.glb"))
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.context.scene.render.fps = 30
bpy.ops.import_scene.gltf(filepath=UAL)
arm = [o for o in bpy.data.objects if o.type == 'ARMATURE'][0]
arm.animation_data_create()
acts = {a.name: a for a in bpy.data.actions}
for name, bones in (
    ("OverhandThrow", ("hand_r", "hand_l", "pelvis", "Head")),
    ("NinjaJump_Start", ("pelvis", "foot_l")),
    ("Hit_Knockback", ("pelvis", "Head", "hand_r")),
    ("LayToIdle", ("pelvis", "Head")),
):
    act = acts.get(name)
    if not act: continue
    arm.animation_data.action = act
    try:
        sl = list(act.slots)
        if sl: arm.animation_data.action_slot = sl[0]
    except Exception: pass
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    print(f"[DUMP] ===== {name} frames {f0}..{f1}")
    for f in range(f0, f1 + 1, 2):
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        row = f"  [DUMP] f{f:3d} "
        for b in bones:
            pb = arm.pose.bones.get(b)
            if pb is None: continue
            w = arm.matrix_world @ pb.matrix.translation
            row += f"{b}=({w.x:+.2f},{w.y:+.2f},{w.z:+.2f}) "
        print(row)
