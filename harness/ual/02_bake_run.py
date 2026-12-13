"""Bake the Mixamo run cycle onto the UAL2 mannequin skeleton.

  blender.exe --background --factory-startup --python harness/ual/02_bake_run.py

Method (hierarchical world-delta retarget):
  For every mapped bone, top-down:
    delta_world   = src_world_rot(f) * src_rest_world_rot^-1
    want_world    = delta_world * dst_rest_world_rot
    local_rot     = dst_parent_world_rot(f)^-1 * want_world
    basis         = dst_rest_local_rot^-1 * local_rot
  Rotations therefore transfer exactly while each rig keeps its own rest
  orientation, and the longer UAL legs are not distorted (rotations only).
  Only the pelvis carries translation: the Mixamo clip moves the hips 2.98 m
  forward over the cycle (true root motion), which is stripped so the clip is
  in-place; the vertical bob is kept and scaled by the hip->ankle length ratio.

Outputs:
  harness/ual/out/ual-locomotion.glb   (UAL armature + Run_Loop + Jog_Loop)
  harness/ual/out/metrics.json         (stride, dur, loop error, bob)
"""
import bpy
import json
import math
import os
import sys
from mathutils import Quaternion, Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
UAL = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
MIX = os.path.join(ROOT, "src", "players", "assets", "mixamo-runner.glb")
OUT = os.path.join(HERE, "out")
FPS = 30

os.makedirs(OUT, exist_ok=True)


def log(*a):
    print("[BAKE]", *a)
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


# --- bone mapping: UAL destination <- Mixamo source --------------------------
PAIRS = [
    ("pelvis", "mixamorig5:Hips"),
    ("spine_01", "mixamorig5:Spine"),
    ("spine_02", "mixamorig5:Spine1"),
    ("spine_03", "mixamorig5:Spine2"),
    ("neck_01", "mixamorig5:Neck"),
    ("Head", "mixamorig5:Head"),
    ("clavicle_l", "mixamorig5:LeftShoulder"),
    ("upperarm_l", "mixamorig5:LeftArm"),
    ("lowerarm_l", "mixamorig5:LeftForeArm"),
    ("hand_l", "mixamorig5:LeftHand"),
    ("clavicle_r", "mixamorig5:RightShoulder"),
    ("upperarm_r", "mixamorig5:RightArm"),
    ("lowerarm_r", "mixamorig5:RightForeArm"),
    ("hand_r", "mixamorig5:RightHand"),
    ("thigh_l", "mixamorig5:LeftUpLeg"),
    ("calf_l", "mixamorig5:LeftLeg"),
    ("foot_l", "mixamorig5:LeftFoot"),
    ("ball_l", "mixamorig5:LeftToeBase"),
    ("thigh_r", "mixamorig5:RightUpLeg"),
    ("calf_r", "mixamorig5:RightLeg"),
    ("foot_r", "mixamorig5:RightFoot"),
    ("ball_r", "mixamorig5:RightToeBase"),
]
for d, s in (("l", "Left"), ("r", "Right")):
    for f in ("Index", "Middle", "Pinky", "Ring", "Thumb"):
        low = f.lower()
        for i in (1, 2, 3):
            PAIRS.append((f"{low}_0{i}_{d}", f"mixamorig5:{s}Hand{f}{i}"))

MAP = dict(PAIRS)


def bone_rest_rot(arm, name):
    """Armature-space rest rotation of a bone (world, object transform applied)."""
    b = arm.data.bones.get(name)
    if b is None:
        return None
    m = arm.matrix_world @ b.matrix_local
    return m.to_quaternion().normalized()


def bone_rest_local_rot(arm, name):
    b = arm.data.bones.get(name)
    if b is None:
        return None
    if b.parent is None:
        return (arm.matrix_world @ b.matrix_local).to_quaternion().normalized()
    m_par = arm.matrix_world @ b.parent.matrix_local
    m_b = arm.matrix_world @ b.matrix_local
    return (m_par.inverted() @ m_b).to_quaternion().normalized()


def world_rot(arm, pose_bone_name):
    pb = arm.pose.bones.get(pose_bone_name)
    if pb is None:
        return None
    return (arm.matrix_world @ pb.matrix).to_quaternion().normalized()


def rest_world_pos(arm, name):
    b = arm.data.bones.get(name)
    return (arm.matrix_world @ b.matrix_local).translation.copy()


def anim_world_pos(arm, name):
    pb = arm.pose.bones.get(name)
    return (arm.matrix_world @ pb.matrix).translation.copy()


def action_fcurves(action):
    out = []
    legacy = getattr(action, "fcurves", None)
    if legacy is not None:
        try:
            return list(legacy)
        except Exception:
            pass
    for layer in getattr(action, "layers", []):
        for strip in getattr(layer, "strips", []):
            for cb in getattr(strip, "channelbags", []):
                out.extend(cb.fcurves)
    return out


def assign_action(arm, action):
    arm.animation_data_create()
    arm.animation_data.action = action
    try:
        slots = list(action.slots)
        if slots:
            arm.animation_data.action_slot = slots[0]
    except Exception:
        pass


# =============================================================================
log("importing sources")
wipe()
ual_objs = import_glb(UAL)
dst = armature_of(ual_objs)

# drop everything but the skeleton from the UAL import (mesh + importer helper)
for o in list(bpy.data.objects):
    if o is not dst:
        bpy.data.objects.remove(o, do_unlink=True)
# UAL's own 43 actions are not used by this bake; park them under fake users so
# the exporter can't pick one up, and remove them before export.
for a in list(bpy.data.actions):
    a.use_fake_user = False

# Now bring the Mixamo rig in. The importer binds its clip to the armature's
# animation_data.action — capture that object explicitly, never by index.
mix_objs = import_glb(MIX)
src = armature_of(mix_objs)
src.name = "MixamoSrc"
src_action = src.animation_data.action if src.animation_data else None
if src_action is None:
    cands = [a for a in bpy.data.actions if "mixamo" in a.name.lower() or "Armature|" in a.name]
    src_action = cands[0] if cands else None
if src_action is None:
    raise RuntimeError("no source action found on the Mixamo import")
log("source action:", src_action.name, "slots:", len(list(src_action.slots)) if hasattr(src_action, "slots") else "n/a")
assign_action(src, src_action)

# remove the Mixamo meshes (we only need the pose)
for o in list(bpy.data.objects):
    if o.type == 'MESH':
        bpy.data.objects.remove(o, do_unlink=True)
for a in list(bpy.data.actions):
    if a is not src_action:
        bpy.data.actions.remove(a)

f0, f1 = int(round(src_action.frame_range[0])), int(round(src_action.frame_range[1]))
log(f"source clip frames {f0}..{f1}  ({(f1 - f0) / FPS:.4f}s)")

# --- rig facts ---------------------------------------------------------------
dst_rest_rot = {}
dst_rest_local = {}
dst_parent = {}
order = []
for dname, sname in PAIRS:
    b = dst.data.bones.get(dname)
    if b is None:
        log("MISSING DST BONE", dname)
        continue
    dst_rest_rot[dname] = bone_rest_rot(dst, dname)
    dst_rest_local[dname] = bone_rest_local_rot(dst, dname)
    dst_parent[dname] = b.parent.name if b.parent else None
    order.append(dname)

# depth order (parents before children)
MAPPED = set(order)
def depth(n):
    d = 0
    p = dst_parent.get(n)
    while p is not None:
        d += 1
        p = dst.data.bones[p].parent.name if dst.data.bones[p].parent else None
    return d
order.sort(key=depth)

root_name = "root"
root_rest_rot = bone_rest_rot(dst, root_name)

# leg length ratio: hip->ankle
def hip_ankle(arm, thigh, calf, foot):
    hip = rest_world_pos(arm, thigh)
    ank = rest_world_pos(arm, foot)
    return (hip - ank).length

ual_leg = 0.5 * (hip_ankle(dst, "thigh_l", "calf_l", "foot_l") + hip_ankle(dst, "thigh_r", "calf_r", "foot_r"))
mix_leg = 0.5 * (hip_ankle(src, "mixamorig5:LeftUpLeg", "mixamorig5:LeftLeg", "mixamorig5:LeftFoot")
                 + hip_ankle(src, "mixamorig5:RightUpLeg", "mixamorig5:RightLeg", "mixamorig5:RightFoot"))
leg_ratio = ual_leg / mix_leg
log(f"leg length UAL={ual_leg:.4f} MIX={mix_leg:.4f} ratio={leg_ratio:.4f}")

# --- sample the source once into plain data ---------------------------------
log("sampling source pose")
src_rest_rot = {s: bone_rest_rot(src, s) for s in MAP.values() if src.data.bones.get(s)}
src_hips_rest = rest_world_pos(src, "mixamorig5:Hips")

frames = list(range(f0, f1 + 1))
samples = []  # per frame: dict bone->delta quaternion, hips world pos
for f in frames:
    bpy.context.scene.frame_set(f)
    bpy.context.view_layer.update()
    deltas = {}
    for dname, sname in PAIRS:
        w = world_rot(src, sname)
        r = src_rest_rot.get(sname)
        if w is None or r is None:
            continue
        deltas[dname] = (w @ r.inverted()).normalized()
    hips_w = anim_world_pos(src, "mixamorig5:Hips")
    samples.append((deltas, hips_w))

log(f"sampled {len(samples)} frames")

# --- helper: apply one baked sample to the destination rig -------------------
def apply_sample(deltas, hips_w, amp=None, bob_scale=1.0, in_place=True):
    """amp: {bone: k} amplitude damping (slerp basis toward rest)."""
    world = {}
    for dname in order:
        d = deltas.get(dname)
        if d is None:
            world[dname] = dst_rest_rot[dname]
            continue
        want = (d @ dst_rest_rot[dname]).normalized()
        par = dst_parent.get(dname)
        if par in world:
            par_w = world[par]
        elif par is not None and dst.data.bones.get(par) is not None:
            par_w = bone_rest_rot(dst, par)
        else:
            par_w = Quaternion()
        local = (par_w.inverted() @ want).normalized()
        basis = (dst_rest_local[dname].inverted() @ local).normalized()
        k = 1.0 if amp is None else amp.get(dname, 1.0)
        if k < 0.999:
            basis = Quaternion().slerp(basis, k)
        world[dname] = want
        pb = dst.pose.bones[dname]
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = basis

    # pelvis translation: keep vertical bob only, scaled by leg ratio
    hips_delta = hips_w - src_hips_rest
    dz = hips_delta.z * leg_ratio * bob_scale
    dx = 0.0 if in_place else hips_delta.x * leg_ratio
    dy = 0.0 if in_place else hips_delta.y * leg_ratio
    pelvis = dst.pose.bones["pelvis"]
    rest = dst.data.bones["pelvis"].matrix_local
    m = Matrix.LocRotScale((dx, dy, dz), world["pelvis"], Vector((1, 1, 1)))
    target = Matrix.Translation(rest.translation) @ m
    pelvis.matrix_basis = rest.inverted() @ target
    return hips_w


ALL_BONES = order


def bake(name, amp=None, bob_scale=1.0):
    act = bpy.data.actions.new(name)
    act.use_fake_user = True
    assign_action(dst, act)
    for i, (deltas, hips_w) in enumerate(samples):
        apply_sample(deltas, hips_w, amp=amp, bob_scale=bob_scale)
        f = i  # keys at 0..N-1: the exported clip then spans exactly (N-1)/fps
        for dname in ALL_BONES:
            dst.pose.bones[dname].keyframe_insert("rotation_quaternion", frame=f, group=dname)
        dst.pose.bones["pelvis"].keyframe_insert("location", frame=f, group="pelvis")
    # constant/linear interpolation is wrong for sampled curves — bezier is smooth
    for fc in action_fcurves(act):
        for kp in fc.keyframe_points:
            kp.interpolation = 'BEZIER'
            kp.handle_left_type = 'AUTO_CLAMPED'
            kp.handle_right_type = 'AUTO_CLAMPED'
    log(f"baked action {name}: {len(samples)} keys, fcurves={len(action_fcurves(act))}")
    return act


def clear_pose():
    for pb in dst.pose.bones:
        pb.rotation_mode = 'QUATERNION'
        pb.rotation_quaternion = (1, 0, 0, 0)
        pb.location = (0, 0, 0)
        pb.scale = (1, 1, 1)


# --- amplitude damping table for the jog ------------------------------------
AMP_LIMB_LEG = 0.70
AMP_LIMB_ARM = 0.80
AMP_SPINE = 0.88
JOG_AMP = {}
for dname in order:
    n = dname
    if n.startswith(("thigh_", "calf_", "foot_", "ball_")):
        JOG_AMP[n] = AMP_LIMB_LEG
    elif n.startswith(("upperarm_", "lowerarm_", "clavicle_")):
        JOG_AMP[n] = AMP_LIMB_ARM
    elif n.startswith(("spine_", "neck_", "Head")):
        JOG_AMP[n] = AMP_SPINE
    else:
        JOG_AMP[n] = 1.0

clear_pose()
run_act = bake("Run_Loop", amp=None, bob_scale=1.0)
clear_pose()
jog_act = bake("Jog_Loop", amp=JOG_AMP, bob_scale=0.82)
clear_pose()

# --- measure stride: how far the planted toe travels backwards per cycle -----
def measure_stride(act):
    assign_action(dst, act)
    toe_rel = []
    hips_world = []
    for i in range(len(samples)):
        f = i
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        hw = anim_world_pos(dst, "pelvis")
        hips_world.append(hw)
        row = {}
        for side in ("l", "r"):
            t = anim_world_pos(dst, "ball_" + side)
            # fore-aft in metres relative to the pelvis (forward = -Y in Blender)
            row[side] = (-(t.y - hw.y), t.z)
        toe_rel.append(row)
    out = {}
    for side in ("l", "r"):
        fore = [r[side][0] for r in toe_rel]
        zs = [r[side][1] for r in toe_rel]
        out[side] = {"fore_range": max(fore) - min(fore),
                     "fore_min": min(fore), "fore_max": max(fore),
                     "z_min": min(zs), "z_range": max(zs) - min(zs)}
    # cycle travel estimate: the further-forward toe swings to further-back
    stride = max(out["l"]["fore_range"], out["r"]["fore_range"])
    bob = max(h.z for h in hips_world) - min(h.z for h in hips_world)
    # loop closure: pose at first key vs last key
    err = 0.0
    for fc in action_fcurves(act):
        if not fc.data_path.endswith("rotation_quaternion") and not fc.data_path.endswith("location"):
            continue
        kps = fc.keyframe_points
        if len(kps) < 2:
            continue
        err = max(err, abs(kps[0].co[1] - kps[-1].co[1]))
    dur = (len(samples) - 1) / FPS
    return {"stride": stride, "bob": bob, "loopMaxDelta": err, "duration": dur,
            "frames": len(samples), "toe": out}


def ground_speed(act, contact_m=0.05):
    """Foot-locked ground speed. A planted toe moves backwards relative to the
    pelvis at exactly the ground speed, so: find the longest.

    For each toe: take the frame of lowest height, grow a contiguous window while
    the toe stays within `contact_m` of that minimum, then least-squares the
    fore-aft slope over the window (m/s). stride per cycle = speed * duration.
    """
    assign_action(dst, act)
    n = len(samples)
    series = {}
    for i in range(n):
        bpy.context.scene.frame_set(i)
        bpy.context.view_layer.update()
        hw = anim_world_pos(dst, "pelvis")
        for side in ("l", "r"):
            t = anim_world_pos(dst, "ball_" + side)
            series.setdefault(side, []).append((-(t.y - hw.y), t.z))
    speeds = []
    dur = (n - 1) / FPS
    for side, pts in series.items():
        zs = [p[1] for p in pts]
        i0 = min(range(n), key=lambda i: zs[i])
        lo = hi = i0
        # grow both directions with wrap, bounded by contact_m and by the cycle
        while True:
            a = (lo - 1) % n
            if (lo - 1) >= i0 - n and zs[a] <= zs[i0] + contact_m and (i0 - lo) < n // 2:
                lo -= 1
            else:
                break
        while True:
            b = (hi + 1) % n
            if (hi + 1) <= i0 + n and zs[b] <= zs[i0] + contact_m and (hi - i0) < n // 2:
                hi += 1
            else:
                break
        idx = list(range(lo, hi + 1))
        if len(idx) < 4:
            continue
        xs = [k / FPS for k in idx]
        ys = [pts[k % n][0] for k in idx]
        mx = sum(xs) / len(xs); my = sum(ys) / len(ys)
        sxx = sum((x - mx) ** 2 for x in xs)
        if sxx < 1e-9:
            continue
        slope = sum((x - mx) * (y - my) for x, y in zip(xs, ys)) / sxx
        if slope < 0:  # only a backwards-travelling (planted) window counts
            speeds.append((side, slope, len(idx)))
    if not speeds:
        return {"speed": 0.0, "stride": 0.0, "dur": dur, "fits": []}
    v = sum(s[1] for s in speeds) / len(speeds)
    return {"speed": -v, "stride": -v * dur, "dur": dur,
            "fits": [{"side": s[0], "slope": round(s[1], 4), "frames": s[2]} for s in speeds]}

clear_pose()
run_m = measure_stride(run_act)
clear_pose()
jog_m = measure_stride(jog_act)
clear_pose()
run_g = ground_speed(run_act)
clear_pose()
jog_g = ground_speed(jog_act)
clear_pose()

log(f"RUN  toeRange={run_m['stride']:.4f} bob={run_m['bob']:.4f} dur={run_m['duration']:.4f}s loopErr={run_m['loopMaxDelta']:.6f}")
log(f"JOG  toeRange={jog_m['stride']:.4f} bob={jog_m['bob']:.4f} dur={jog_m['duration']:.4f}s loopErr={jog_m['loopMaxDelta']:.6f}")
log(f"RUN  groundSpeed={run_g['speed']:.3f} m/s  stridePerCycle={run_g['stride']:.4f} m  fits={run_g['fits']}")
log(f"JOG  groundSpeed={jog_g['speed']:.3f} m/s  stridePerCycle={jog_g['stride']:.4f} m  fits={jog_g['fits']}")

# --- export ------------------------------------------------------------------
for a in list(bpy.data.actions):
    if a not in (run_act, jog_act):
        bpy.data.actions.remove(a)

bpy.ops.object.select_all(action='DESELECT')
dst.select_set(True)
bpy.context.view_layer.objects.active = dst

# sample exactly the keyed span so the clip duration is (N-1)/fps with no
# duplicated frame at the loop seam
bpy.context.scene.frame_start = 0
bpy.context.scene.frame_end = len(samples) - 1

out_glb = os.path.join(OUT, "ual-locomotion.glb")
bpy.ops.export_scene.gltf(
    filepath=out_glb,
    export_format='GLB',
    use_selection=True,
    export_animations=True,
    export_animation_mode='ACTIONS',
    export_bake_animation=True,
    export_force_sampling=True,
    export_nla_strips=False,
    export_apply=False,
    export_yup=True,
    export_skins=True,
    export_optimize_animation_size=False,
    export_anim_single_armature=True,
)
log("exported", out_glb, os.path.getsize(out_glb), "bytes")

metrics = {
    "fps": FPS,
    "legLengthRatio": leg_ratio,
    "ualLeg": ual_leg,
    "mixamoLeg": mix_leg,
    "run": {**run_m, "ground": run_g},
    "jog": {**jog_m, "ground": jog_g},
}
with open(os.path.join(OUT, "metrics.json"), "w") as fh:
    json.dump(metrics, fh, indent=2)
log("wrote metrics.json")
log("DONE")
