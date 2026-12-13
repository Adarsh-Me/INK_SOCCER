import bpy, os, math
from mathutils import Vector

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
GLB = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
bpy.ops.import_scene.gltf(filepath=GLB)

arm = bpy.data.objects["Armature"]
ob = bpy.data.objects["Mannequin"]
me = ob.data

print("=== BONE REST (armature space) head -> tail ===")
for b in arm.data.bones:
    if "leaf" in b.name or any(k in b.name for k in ("index_", "middle_", "pinky_", "ring_", "thumb_")):
        continue
    h = b.head_local
    t = b.tail_local
    print("  %-12s head(%6.3f,%6.3f,%6.3f) tail(%6.3f,%6.3f,%6.3f) len=%.3f" % (
        b.name, h.x, h.y, h.z, t.x, t.y, t.z, (t - h).length))

print("=== MATERIAL SLOTS ON MESH ===")
for i, m in enumerate(me.materials):
    n = sum(1 for p in me.polygons if p.material_index == i)
    print("   slot %d %-12s polys=%d" % (i, m.name, n))

# dominant group per vertex
gnames = [g.name for g in ob.vertex_groups]
print("=== VGROUP COUNTS (weight>0.5) ===")
counts = {}
for v in me.vertices:
    best = None
    bw = -1
    for g in v.groups:
        if g.weight > bw:
            bw = g.weight
            best = g.group
    counts[gnames[best]] = counts.get(gnames[best], 0) + 1
for k in sorted(counts, key=lambda k: -counts[k]):
    print("   %-14s %d" % (k, counts[k]))

# bounds per dominant region, aggregated
print("=== REGION BOUNDS (dominant group) ===")
regions = {}
for v in me.vertices:
    best = None
    bw = -1
    for g in v.groups:
        if g.weight > bw:
            bw = g.weight
            best = g.group
    nm = gnames[best]
    regions.setdefault(nm, []).append(v.co.copy())
for k in sorted(regions):
    vs = regions[k]
    xs = [v.x for v in vs]; ys = [v.y for v in vs]; zs = [v.z for v in vs]
    print("   %-13s n=%4d x[%6.3f,%6.3f] y[%6.3f,%6.3f] z[%6.3f,%6.3f]" % (
        k, len(vs), min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)))

# arm axis: shoulder to elbow to wrist
for side in "lr":
    sh = arm.data.bones["upperarm_%s" % side]
    el = arm.data.bones["lowerarm_%s" % side]
    wr = arm.data.bones["hand_%s" % side]
    print("%s upperarm head=%s tail=%s len=%.3f ; hand head=%s" % (
        side, tuple(round(x, 3) for x in sh.head_local), tuple(round(x, 3) for x in sh.tail_local),
        (sh.tail_local - sh.head_local).length, tuple(round(x, 3) for x in wr.head_local)))
# leg
for side in "lr":
    th = arm.data.bones["thigh_%s" % side]
    ca = arm.data.bones["calf_%s" % side]
    fo = arm.data.bones["foot_%s" % side]
    print("%s thigh head=%s tail=%s ; calf tail=%s ; foot head=%s tail=%s" % (
        side, tuple(round(x, 3) for x in th.head_local), tuple(round(x, 3) for x in th.tail_local),
        tuple(round(x, 3) for x in ca.tail_local), tuple(round(x, 3) for x in fo.head_local),
        tuple(round(x, 3) for x in fo.tail_local)))
print("Head bone:", tuple(round(x, 3) for x in arm.data.bones["Head"].head_local),
      tuple(round(x, 3) for x in arm.data.bones["Head"].tail_local))
print("spine_03:", tuple(round(x, 3) for x in arm.data.bones["spine_03"].head_local))
print("pelvis:", tuple(round(x, 3) for x in arm.data.bones["pelvis"].head_local))
print("neck_01:", tuple(round(x, 3) for x in arm.data.bones["neck_01"].head_local),
      tuple(round(x, 3) for x in arm.data.bones["neck_01"].tail_local))

# head region analysis: max y (front is +Z earlier? no facing +Z means front is +Z world? model faces +Z)
print("=== HEAD VERT RANGE (dominant Head) ===")
hv = [v for v in me.vertices if gnames[max(v.groups, key=lambda g: g.weight).group] == "Head"]
print("  n=", len(hv))
zs = [v.co.z for v in hv]; ys = [v.co.y for v in hv]; xs = [v.co.x for v in hv]
print("  x[%.3f,%.3f] y[%.3f,%.3f] z[%.3f,%.3f]" % (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs)))
# slice profile of head at various z
for z0 in [1.55, 1.6, 1.65, 1.7, 1.75, 1.78, 1.80]:
    sl = [v.co for v in hv if abs(v.co.z - z0) < 0.012]
    if sl:
        print("   z=%.2f n=%3d x[%.3f,%.3f] y[%.3f,%.3f]" % (
            z0, len(sl), min(v.x for v in sl), max(v.x for v in sl),
            min(v.y for v in sl), max(v.y for v in sl)))
bpy.ops.wm.quit_blender()
