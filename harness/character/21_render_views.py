"""Render the character .blend from three angles so a human can judge it."""
import bpy, os, math, sys
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
OUT = os.path.join(ROOT, r"harness\character\out")
BLEND = sys.argv[sys.argv.index("--blend") + 1] if "--blend" in sys.argv else os.path.join(OUT, "footballer_v2.blend")
TAG = sys.argv[sys.argv.index("--tag") + 1] if "--tag" in sys.argv else "v2"

bpy.ops.wm.open_mainfile(filepath=BLEND)

sc = bpy.context.scene
try:
    sc.render.engine = 'BLENDER_EEVEE_NEXT'
except TypeError:
    sc.render.engine = 'BLENDER_EEVEE'
sc.render.resolution_x = 620
sc.render.resolution_y = 900
sc.render.film_transparent = False
sc.view_settings.view_transform = 'Standard'

# neutral studio backdrop
bpy.ops.mesh.primitive_plane_add(size=40, location=(0, 0, -0.002))
floor = bpy.context.object
fm = bpy.data.materials.new("Floor"); fm.use_nodes = True
fm.node_tree.nodes["Principled BSDF"].inputs["Base Color"].default_value = (0.42, 0.44, 0.48, 1)
floor.data.materials.append(fm)

bpy.ops.object.light_add(type='SUN', location=(3, -4, 6))
key = bpy.context.object
key.data.energy = 4.0
key.rotation_euler = (math.radians(52), 0, math.radians(35))
bpy.ops.object.light_add(type='AREA', location=(-3.5, -2.5, 2.2))
fill = bpy.context.object
fill.data.energy = 220
fill.data.size = 4
bpy.ops.object.light_add(type='AREA', location=(0, 3.2, 2.6))
rim = bpy.context.object
rim.data.energy = 160
rim.data.size = 3

world = bpy.data.worlds.new("W") if not bpy.data.worlds else bpy.data.worlds[0]
sc.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.55, 0.57, 0.62, 1)
world.node_tree.nodes["Background"].inputs[1].default_value = 1.0

bpy.ops.object.camera_add()
cam = bpy.context.object
cam.data.lens = 62
sc.camera = cam

target = Vector((0, 0, 0.95))
VIEWS = {
    "front":   (0, -4.6, 1.05),
    "side":    (4.6, 0, 1.05),
    "quarter": (3.2, -3.2, 1.35),
    "face":    (0.35, -1.25, 1.72),
}


def look_at(obj, at):
    d = obj.location - at
    obj.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()


for name, pos in VIEWS.items():
    cam.location = Vector(pos)
    at = Vector((0, 0, 1.72)) if name == "face" else target
    if name == "face":
        cam.data.lens = 85
    look_at(cam, at)
    sc.render.filepath = os.path.join(OUT, "%s-%s.png" % (TAG, name))
    bpy.ops.render.render(write_still=True)
    print("RENDERED", sc.render.filepath)
