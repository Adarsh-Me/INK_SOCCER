import bpy, sys, os
p = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\harness\ual2-extract\UAL2_Standard.glb"
if not os.path.exists(p):
    cands = [os.path.join(r, f) for r, _, fs in os.walk(r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer\harness") for f in fs if f.lower().endswith('.glb')]
    print("MISSING; found:", cands[:10]); sys.exit()
bpy.ops.import_scene.gltf(filepath=p)
print("=== OBJECTS ===")
for o in bpy.data.objects:
    print(f"  {o.type:10s} {o.name!r} parent={o.parent.name if o.parent else None} data={o.data.name if o.data else None}")
print("=== MESHES ===")
for o in bpy.data.objects:
    if o.type != 'MESH': continue
    me = o.data
    print(f"  {o.name}: verts={len(me.vertices)} polys={len(me.polygons)} mats={[m.name if m else None for m in me.materials]} vgroups={len(o.vertex_groups)}")
    vs = [o.matrix_world @ v.co for v in me.vertices]
    if vs:
        zs = [v.z for v in vs]; xs = [v.x for v in vs]; ys = [v.y for v in vs]
        print(f"    bounds x[{min(xs):.3f},{max(xs):.3f}] y[{min(ys):.3f},{max(ys):.3f}] z[{min(zs):.3f},{max(zs):.3f}]")
print("=== MATERIALS ===")
for m in bpy.data.materials:
    print("  ", m.name, "use_nodes=", m.use_nodes)
print("=== IMAGES ===")
for im in bpy.data.images:
    print("  ", im.name, im.size[:])
arm = next((o for o in bpy.data.objects if o.type=='ARMATURE'), None)
if arm:
    bones = [b.name for b in arm.data.bones]
    print(f"=== ARMATURE {arm.name}: {len(bones)} bones")
    print("  " + ", ".join(bones))
print("=== ACTIONS ===")
acts = sorted(bpy.data.actions, key=lambda a: a.name)
print("count", len(acts))
for a in acts[:6]:
    print("  ", a.name, a.frame_range[:])
