import bpy, sys, os, json

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
GLB = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")

bpy.ops.import_scene.gltf(filepath=GLB)

print("=== OBJECTS ===")
for o in bpy.data.objects:
    print("  %-10s %r parent=%s data=%s" % (o.type, o.name, o.parent.name if o.parent else None,
                                            o.data.name if o.data else None))

print("=== MESHES ===")
for o in bpy.data.objects:
    if o.type != 'MESH':
        continue
    me = o.data
    print("  %s: verts=%d polys=%d loops=%d mats=%s vgroups=%d" % (
        o.name, len(me.vertices), len(me.polygons), len(me.loops),
        [m.name if m else None for m in me.materials], len(o.vertex_groups)))
    vs = [o.matrix_world @ v.co for v in me.vertices]
    zs = [v.z for v in vs]; xs = [v.x for v in vs]; ys = [v.y for v in vs]
    print("    bounds x[%.4f,%.4f] y[%.4f,%.4f] z[%.4f,%.4f]" % (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)))
    print("    matrix_world=", [round(x, 5) for r in o.matrix_world for x in r])
    print("    modifiers=", [(m.type, m.name) for m in o.modifiers])

print("=== MATERIALS ===")
for m in bpy.data.materials:
    print("  ", m.name[:60].replace("\n", "\\n"), m.use_nodes)

print("=== IMAGES ===", len(bpy.data.images))

arm = next((o for o in bpy.data.objects if o.type == 'ARMATURE'), None)
if arm:
    bones = [b.name for b in arm.data.bones]
    print("=== ARMATURE %r: %d bones" % (arm.name, len(bones)))
    for i, b in enumerate(arm.data.bones):
        print("   %2d %-40s parent=%s" % (i, b.name, b.parent.name if b.parent else None))
    print("  armature modifiers on mesh:", [(m.type, m.object.name if getattr(m, 'object', None) else None)
                                            for o in bpy.data.objects if o.type == 'MESH' for m in o.modifiers])

print("=== ACTIONS ===")
acts = sorted(bpy.data.actions, key=lambda a: a.name)
print("count", len(acts))
for a in acts:
    fr = a.frame_range
    print("   %-40s %s..%s" % (a.name, fr[0], fr[1]))
print("scene fps", bpy.context.scene.render.fps)
bpy.ops.wm.quit_blender()
