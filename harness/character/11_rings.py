import bpy, bmesh, os, json
from mathutils import Vector
from collections import defaultdict

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
SRC = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
bpy.ops.import_scene.gltf(filepath=SRC)
for o in list(bpy.data.objects):
    if o.name not in ("Mannequin", "Armature"):
        bpy.data.objects.remove(o, do_unlink=True)
ob = bpy.data.objects["Mannequin"]
me = ob.data
gnames = [g.name for g in ob.vertex_groups]
arm = bpy.data.objects["Armature"]
if arm.animation_data:
    arm.animation_data.action = None
p0 = arm.data.bones["pelvis"].head_local
for v in me.vertices:
    pass

dom = []
for v in me.vertices:
    best, bw = -1, -1
    for g in v.groups:
        if g.weight > bw:
            bw, best = g.weight, g.group
    dom.append(gnames[best] if best >= 0 else "?")

parent = list(range(len(me.vertices)))
def find(a):
    while parent[a] != a:
        parent[a] = parent[parent[a]]
        a = parent[a]
    return a
for e in me.edges:
    ra, rb = find(e.vertices[0]), find(e.vertices[1])
    if ra != rb:
        parent[rb] = ra
comps = defaultdict(list)
for i in range(len(me.vertices)):
    comps[find(i)].append(i)

print("=== RING STRUCTURE OF KEY PIECES (distinct z or x, with counts) ===")
inter = (0.052, 0.160)   # x
def show(tag, comp, axis):
    if comp is None:
        print("  %s: MISSING" % tag)
        return
    vals = defaultdict(int)
    for i in comp:
        vals[round(me.vertices[i].co[axis], 4)] += 1
    print("  %-22s n=%3d axis=%s: %s" % (tag, len(comp), "xyz"[axis],
          " ".join("%.3f(%d)" % (k, v) for k, v in sorted(vals.items()))))

# find the component nearest a probe point
def pick(pt, axis_lo=None, axis_hi=None):
    pt = Vector(pt)
    best = None
    for root, vs in comps.items():
        if axis_lo is not None:
            zs = [me.vertices[i].co.z for i in vs]
            if not (axis_lo <= sum(zs) / len(zs) <= axis_hi):
                continue
        d = min((me.vertices[i].co - pt).length for i in vs)
        if best is None or d < best[0]:
            best = (d, vs)
    return best[1] if best else None

# torso pieces: pick components whose centroid is in the torso and |x|<0.2
torso = []
for root, vs in comps.items():
    xs = [me.vertices[i].co.x for i in vs]
    zs = [me.vertices[i].co.z for i in vs]
    ys = [me.vertices[i].co.y for i in vs]
    if 1.00 < sum(zs) / len(zs) < 1.56 and max(xs) < 0.25 and max(abs(y) for y in ys) < 0.20:
        torso.append((len(vs), vs, zs))
torso.sort(key=lambda t: -t[0])
for n, vs, zs in torso:
    show("torso n=%d" % n, vs, 2)

show("neck", pick((0, 0.02, 1.55), 1.48, 1.62), 2)
show("upperarm 81", pick((0.2, 0.06, 1.44), None, None), 0)
show("calf 84", pick((0.09, 0.02, 0.3), 0.20, 0.40), 2)
show("thigh 60", pick((0.09, 0.0, 0.75), 0.60, 0.90), 2)
show("foot", pick((0.09, -0.1, 0.05), 0.0, 0.06), 2)
show("headpiece", pick((0, 0, 1.80), 1.70, 1.90), 2)

# ------------------------------------------------------------------ coverage audit on the T-pose
print("=== FRONT COVERAGE MAP (first hit material) ===")
for i, m in enumerate(me.materials):
    pass
MAT = {0: "S", 1: "J", 2: "T", 3: "H", 4: "K", 5: "B", 6: "A", 7: "E"}

def first_mat(x, z):
    hit, loc, nor, idx = ob.ray_cast(Vector((x, -1.2, z)), Vector((0, 1, 0)), distance=3.0)
    if not hit:
        return "."
    return MAT.get(me.polygons[idx].material_index, "?")

zs = [1.83 - 0.01 * i for i in range(184)]
print("        " + "".join("%d" % (i % 10) for i in range(45)))
for z in zs:
    row = ""
    for i in range(45):
        x = -0.22 + 0.01 * i
        row += first_mat(x, z)
    print("  z=%.2f %s" % (z, row))
bpy.ops.wm.quit_blender()
