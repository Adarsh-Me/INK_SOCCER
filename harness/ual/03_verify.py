"""Verify the baked run against the Mixamo source, then render contact sheets.

  blender.exe --background --factory-startup --python harness/ual/03_verify.py

1. Re-imports Mixamo source + baked ual-locomotion.glb.
2. For both rigs prints, per frame, the toe position relative to the hips
   (fore-aft in metres, height above the hips' ground plane) so the transfer can
   be compared number for number.
3. Renders 8 frames of each baked clip from a side camera into
   harness/ual/out/render/ for eyeball verification.
"""
import bpy
import os
import sys
import math
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
UAL = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
MIX = os.path.join(ROOT, "src", "players", "assets", "mixamo-runner.glb")
BAKED = os.path.join(HERE, "out", "ual-locomotion.glb")
RD = os.path.join(HERE, "out", "render")
FPS = 30
os.makedirs(RD, exist_ok=True)


def log(*a):
    print("[VERIFY]", *a)
    sys.stdout.flush()


def wipe():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.render.fps = FPS


def import_glb(path):
    before = set(bpy.data.objects)
    bpy.ops.import_scene.gltf(filepath=path)
    return [o for o in bpy.data.objects if o not in before]


def armature_of(objs):
    for o in objs:
        if o.type == 'ARMATURE':
            return o
    return None


def wpos(arm, name):
    pb = arm.pose.bones.get(name)
    return (arm.matrix_world @ pb.matrix).translation.copy()


def facing_sign(arm, hips, toe):
    """+1 if the toes point +Y, -1 if -Y."""
    r = wpos(arm, toe).y - wpos(arm, hips).y
    return 1 if r > 0 else -1


def report(tag, arm, action, hips_bone, toes, frames):
    arm.animation_data_create()
    arm.animation_data.action = action
    try:
        slots = list(action.slots)
        if slots:
            arm.animation_data.action_slot = slots[0]
    except Exception:
        pass
    sgn = facing_sign(arm, hips_bone, toes[0])
    log(f"--- {tag}: facing_sign={sgn} action={action.name}")
    rows = []
    for f in frames:
        bpy.context.scene.frame_set(f)
        bpy.context.view_layer.update()
        h = wpos(arm, hips_bone)
        row = [f]
        for t in toes:
            p = wpos(arm, t)
            fwd = (p.y - h.y) * sgn
            row += [fwd, p.z - h.z]
        rows.append(row)
        log(f"  f{f:3d} " + "  ".join(f"{t}: fwd={r[0]:+.3f} dz={r[1]:+.3f}" for t, r in zip(toes, [row[1:3], row[3:5]])))
    # ranges
    if rows:
        fwd_l = [r[1] for r in rows]
        fwd_r = [r[3] for r in rows]
        log(f"  RANGE fwd_l={max(fwd_l)-min(fwd_l):.3f} fwd_r={max(fwd_r)-min(fwd_r):.3f}")
    return rows


# ---------- source ----------
wipe()
ual_objs = import_glb(UAL)
# keep the mannequin mesh: it gives the renders real geometry
mix_objs = import_glb(MIX)
src = armature_of(mix_objs)
src_act = src.animation_data.action
for o in list(bpy.data.objects):
    if o.type == 'MESH' and o.name != 'Mannequin':
        bpy.data.objects.remove(o, do_unlink=True)
f0, f1 = int(round(src_act.frame_range[0])), int(round(src_act.frame_range[1]))
log(f"source clip {src_act.name} frames {f0}..{f1}")
report("MIXAMO", src, src_act, "mixamorig5:Hips",
       ["mixamorig5:LeftToeBase", "mixamorig5:RightToeBase"], list(range(f0, f1 + 1, 3)))

# ---------- baked ----------
wipe()
baked_objs = import_glb(BAKED)
dst = armature_of(baked_objs)
acts = {a.name: a for a in bpy.data.actions}
log("baked actions:", list(acts))
for name in ("Run_Loop", "Jog_Loop"):
    a = acts.get(name)
    if not a:
        log("MISSING", name); continue
    fr = a.frame_range
    log(f"{name} frames {fr[0]:.1f}..{fr[1]:.1f} dur={(fr[1]-fr[0])/FPS:.4f}s")
    report(name, dst, a, "pelvis", ["ball_l", "ball_r"],
           [int(round(x)) for x in range(int(round(fr[0])), int(round(fr[1])) + 1, 2)])

# ---------- render ----------
def setup_render(name):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.samples = 24
    sc.cycles.device = 'CPU'
    sc.render.resolution_x = 340
    sc.render.resolution_y = 460
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = False
    sc.view_settings.view_transform = 'Standard'
    # world
    w = bpy.data.worlds.new("W")
    w.use_nodes = True
    w.node_tree.nodes["Background"].inputs[0].default_value = (0.10, 0.11, 0.16, 1)
    w.node_tree.nodes["Background"].inputs[1].default_value = 1.0
    sc.world = w
    # key light
    ld = bpy.data.lights.new("Key", 'SUN')
    ld.energy = 3.5
    lo = bpy.data.objects.new("Key", ld)
    lo.rotation_euler = (math.radians(55), 0, math.radians(35))
    sc.collection.objects.link(lo)
    # camera: side view looking along +X
    cd = bpy.data.cameras.new("Cam")
    cd.lens = 55
    co = bpy.data.objects.new("Cam", cd)
    co.location = (4.6, 0.0, 1.0)
    co.rotation_euler = (math.radians(90), 0, math.radians(90))
    sc.collection.objects.link(co)
    sc.camera = co
    # floor
    bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
    return sc


def render_clip(act, tag, n_frames=8):
    sc = setup_render(tag)
    dst.animation_data_create()
    dst.animation_data.action = act
    try:
        slots = list(act.slots)
        if slots:
            dst.animation_data.action_slot = slots[0]
    except Exception:
        pass
    f0, f1 = int(round(act.frame_range[0])), int(round(act.frame_range[1]))
    span = f1 - f0
    for i in range(n_frames):
        f = f0 + int(round(span * i / n_frames))
        sc.frame_set(f)
        sc.render.filepath = os.path.join(RD, f"{tag}_{i:02d}_f{f:03d}.png")
        bpy.ops.render.render(write_still=True)
        log("rendered", sc.render.filepath)


run = acts.get("Run_Loop")
if run:
    render_clip(run, "run", 8)
jog = acts.get("Jog_Loop")
if jog:
    render_clip(jog, "jog", 6)
log("DONE")
