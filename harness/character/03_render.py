"""Reusable preview renderer.

Usage:
  blender --background --factory-startup --python 03_render.py -- <input.glb|.blend> <outprefix>
                                                              [--pose ACTION:FRAME]
Renders ortho front / side / quarter (+ head close-up) into harness/character/out/.
"""
import bpy, sys, os, math
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
OUT = os.path.join(ROOT, "harness", "character", "out")

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
src = argv[0] if argv else os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
prefix = argv[1] if len(argv) > 1 else "raw"
pose = None
if "--pose" in argv:
    pose = argv[argv.index("--pose") + 1]

# ---------------------------------------------------------------- load scene
if src.lower().endswith(".blend"):
    bpy.ops.wm.open_mainfile(filepath=src)
else:
    bpy.ops.import_scene.gltf(filepath=src)

for name in ("Cube", "Icosphere", "Camera", "Light", "Sphere", "Plane"):
    ob = bpy.data.objects.get(name)
    if ob is not None:
        bpy.data.objects.remove(ob, do_unlink=True)

scene = bpy.context.scene
arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
mesh = next((o for o in bpy.data.objects if o.type == 'MESH'), None)

# optional pose
if pose and arm is not None:
    act_name, fr = pose.split(":")
    act = bpy.data.actions.get(act_name)
    if act is None:
        print("POSE MISSING", act_name)
    else:
        if arm.animation_data is None:
            arm.animation_data_create()
        arm.animation_data.action = act
        # blender 5 layered actions: assign the slot too
        try:
            slots = act.slots
            if len(slots) and arm.animation_data.action_slot is None:
                arm.animation_data.action_slot = slots[0]
        except Exception as e:
            print("slot assign skipped:", e)
        scene.frame_set(int(fr))
        print("posed", act_name, fr)

# ---------------------------------------------------------------- materials -> flat viewport colours
def srgb_to_lin(c):
    return c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4

for m in bpy.data.materials:
    if not m.use_nodes:
        continue
    bsdf = next((n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED'), None)
    if bsdf is None:
        continue
    bc = bsdf.inputs['Base Color'].default_value
    m.diffuse_color = bc
    if 'Roughness' in bsdf.inputs:
        bsdf.inputs['Roughness'].default_value = 0.75
    if 'Metallic' in bsdf.inputs:
        bsdf.inputs['Metallic'].default_value = 0.0

# ---------------------------------------------------------------- world + lights
world = bpy.data.worlds.get("World") or bpy.data.worlds.new("World")
scene.world = world
world.use_nodes = True
bg = world.node_tree.nodes.get("Background")
if bg:
    bg.inputs[0].default_value = (0.30, 0.33, 0.38, 1.0)
    bg.inputs[1].default_value = 1.0

def add_light(name, kind, loc, energy, rot=(0, 0, 0), size=None):
    ld = bpy.data.lights.new(name, kind)
    ld.energy = energy
    if size is not None and hasattr(ld, "size"):
        ld.size = size
    lo = bpy.data.objects.new(name, ld)
    lo.location = loc
    lo.rotation_euler = rot
    scene.collection.objects.link(lo)
    return lo

add_light("Key", 'SUN', (3, -4, 6), 3.0, (math.radians(50), math.radians(10), math.radians(40)))
add_light("Fill", 'SUN', (-4, -3, 2), 1.2, (math.radians(75), 0, math.radians(-50)))
add_light("Rim", 'SUN', (0, 5, 4), 1.5, (math.radians(120), 0, 0))

# ---------------------------------------------------------------- ground
bpy.ops.mesh.primitive_plane_add(size=12, location=(0, 0, 0))
ground = bpy.context.object
gm = bpy.data.materials.new("GroundTmp")
gm.use_nodes = True
gb = next(n for n in gm.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
gb.inputs['Base Color'].default_value = (0.16, 0.30, 0.16, 1)
gb.inputs['Roughness'].default_value = 0.9
ground.data.materials.append(gm)

# ---------------------------------------------------------------- camera
cam_data = bpy.data.cameras.new("Cam")
cam_data.type = 'ORTHO'
cam = bpy.data.objects.new("Cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam

scene.render.resolution_x = 620
scene.render.resolution_y = 900
scene.render.film_transparent = False
scene.view_settings.view_transform = 'Standard'
scene.view_settings.look = 'None'
try:
    scene.render.engine = 'BLENDER_EEVEE_NEXT'
except Exception:
    try:
        scene.render.engine = 'BLENDER_EEVEE'
    except Exception:
        scene.render.engine = 'BLENDER_WORKBENCH'
print("ENGINE", scene.render.engine)
try:
    scene.eevee.taa_render_samples = 16
except Exception:
    pass

TARGET = Vector((0, 0, 0.95))

VIEWS = [
    ("front",   (0, -6, 0.95),          2.05, 900),
    ("side",    (6, 0, 0.95),           2.05, 900),
    ("quarter", (4.2, -4.2, 2.2),       2.15, 900),
]
if "--head" in argv:
    VIEWS = [("headfront", (0, -6, 1.70), 0.45, 620),
             ("headquarter", (3.0, -5.0, 1.85), 0.50, 620)]

for name, loc, oscale, resy in VIEWS:
    cam.location = Vector(loc)
    d = (TARGET - cam.location).normalized()
    cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    if name.startswith("head"):
        tgt = Vector((0, 0, 1.70))
        d = (tgt - cam.location).normalized()
        cam.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    cam.data.ortho_scale = oscale
    scene.render.resolution_y = resy
    path = os.path.join(OUT, "%s-%s.png" % (prefix, name))
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print("WROTE", path, os.path.getsize(path))
bpy.ops.wm.quit_blender()
