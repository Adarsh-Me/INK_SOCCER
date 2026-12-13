"""Diagnostic: is the tan seam a hole in the garment, or the body poking through?

Renders the character twice from the same camera:
  A) garments only  (skin faces deleted)  -> a hole shows as background colour
  B) body only      (garment faces hidden) -> shows where the body bulges
"""
import bpy, bmesh, os, math, sys
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
OUT = os.path.join(ROOT, r"harness\character\out")
blend = sys.argv[sys.argv.index("--blend") + 1]

bpy.ops.wm.open_mainfile(filepath=blend)
ob = bpy.data.objects["Mannequin"]
me = ob.data
skin_idx = [i for i, m in enumerate(me.materials) if m and m.name == "K_Skin"]
print("materials:", [m.name if m else None for m in me.materials], "skin slots:", skin_idx)

sc = bpy.context.scene
sc.render.resolution_x = 620
sc.render.resolution_y = 900
sc.view_settings.view_transform = 'Standard'
try:
    sc.render.engine = 'BLENDER_EEVEE_NEXT'
except TypeError:
    sc.render.engine = 'BLENDER_EEVEE'

bpy.ops.object.light_add(type='SUN', location=(3, -4, 6))
bpy.context.object.data.energy = 4.0
bpy.context.object.rotation_euler = (math.radians(52), 0, math.radians(35))
bpy.ops.object.camera_add(location=(0, -3.4, 1.05))
cam = bpy.context.object
cam.data.lens = 85
sc.camera = cam
d = cam.location - Vector((0, 0, 1.2))
cam.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
world = bpy.data.worlds[0] if bpy.data.worlds else bpy.data.worlds.new("W")
sc.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs[0].default_value = (0.0, 0.8, 0.4, 1)  # green = hole

def render(tag):
    sc.render.filepath = os.path.join(OUT, "diag-%s.png" % tag)
    bpy.ops.render.render(write_still=True)
    print("RENDERED", sc.render.filepath)

# A) delete skin faces
bm = bmesh.new()
bm.from_mesh(me)
kill = [f for f in bm.faces if f.material_index in skin_idx]
print("garment faces kept:", len(bm.faces) - len(kill), " skin faces removed:", len(kill))
bmesh.ops.delete(bm, geom=kill, context='FACES')
bm.to_mesh(me)
bm.free()
render("garments-only")
