import bpy, bmesh, os, json
from mathutils import Vector
from collections import defaultdict

ROOT = r"C:\Users\prabhat\OneDrive\Desktop\codingbase\Video\Soccer_Racer"
GLB = os.path.join(ROOT, "harness", "ual2-extract", "UAL2_Standard.glb")
bpy.ops.import_scene.gltf(filepath=GLB)
for n in ("Cube", "Icosphere", "Camera", "Light"):
    o = bpy.data.objects.get(n)
    if o:
        bpy.data.objects.remove(o, do_unlink=True)

ob = bpy.data.objects["Mannequin"]
me = ob.data
gnames = [g.name for g in ob.vertex_groups]

dom = []
for v in me.vertices:
    best, bw = -1, -1.0
    for g in v.groups:
        if g.weight > bw:
            bw, best = g.weight, g.group
    dom.append(gnames[best] if best >= 0 else None)

# union-find over edges -> connected components
parent = list(range(len(me.vertices)))
def find(a):
    while parent[a] != a:
        parent[a] = parent[parent[a]]
        a = parent[a]
    return a
def union(a, b):
    ra, rb = find(a), find(b)
    if ra != rb:
        parent[rb] = ra
for e in me.edges:
    union(e.vertices[0], e.vertices[1])

comps = defaultdict(list)
for i in range(len(me.vertices)):
    comps[find(i)].append(i)

print("=== CONNECTED COMPONENTS: %d ===" % len(comps))
rows = []
for root, verts in comps.items():
    if len(verts) < 3:
        continue
    vs = set(verts)
    nf = sum(1 for p in me.polygons if p.vertices[0] in vs)
    xs = [me.vertices[i].co.x for i in verts]
    ys = [me.vertices[i].co.y for i in verts]
    zs = [me.vertices[i].co.z for i in verts]
    hist = defaultdict(int)
    for i in verts:
        hist[dom[i]] += 1
    top = sorted(hist.items(), key=lambda kv: -kv[1])[:2]
    rows.append((min(zs), len(verts), nf, xs, ys, zs, top))
rows.sort(key=lambda r: -r[0])
for z0, nv, nf, xs, ys, zs, top in rows:
    print("  v=%4d f=%4d  x[%6.3f,%6.3f] y[%6.3f,%6.3f] z[%6.3f,%6.3f]  %s" % (
        nv, nf, min(xs), max(xs), min(ys), max(ys), min(zs), max(zs),
        ", ".join("%s:%d" % t for t in top)))

# ---------------------------------------------------------------- head raycast profile
print("=== HEAD FRONT PROFILE (raycast from y=-1 toward +Y) ===")
def cast(x, z):
    hit, loc, nor, idx = ob.ray_cast(Vector((x, -1.0, z)), Vector((0, 1, 0)), distance=3.0)
    return (loc, nor) if hit else (None, None)

for z in [1.55, 1.58, 1.62, 1.66, 1.68, 1.70, 1.72, 1.74, 1.76, 1.78, 1.80, 1.82]:
    l, n = cast(0.0, z)
    left = cast(-0.032, z)[0]
    right = cast(0.032, z)[0]
    print("  z=%.2f  ymid=%s y(-0.032)=%s y(+0.032)=%s" % (
        z, "%.4f" % l.y if l else "-", "%.4f" % left.y if left else "-", "%.4f" % right.y if right else "-"))

print("=== HEAD WIDTH (raycast from x=-1) ===")
for z in [1.68, 1.70, 1.72, 1.74, 1.76]:
    hit, loc, nor, idx = ob.ray_cast(Vector((-1.0, 0.0, z)), Vector((1, 0, 0)), distance=3.0)
    print("  z=%.2f xmax=%s" % (z, "%.4f" % loc.x if hit else "-"))

print("=== BODY SLICES (all verts, |y| extreme & x extreme) ===")
for z0 in [1.44, 1.46, 1.48, 1.50, 1.52, 1.10, 1.05, 1.00, 0.95, 0.90, 0.86, 0.80, 0.76, 0.72, 0.70, 0.66,
           0.55, 0.52, 0.48, 0.44, 0.36, 0.24, 0.20, 0.16, 0.14, 0.12, 0.10]:
    sl = [v.co for v in me.vertices if abs(v.co.z - z0) < 0.008]
    if not sl:
        print("  z=%.2f (no verts)" % z0)
        continue
    print("  z=%.2f n=%4d x[%6.3f,%6.3f] y[%6.3f,%6.3f]" % (
        z0, len(sl), min(v.x for v in sl), max(v.x for v in sl),
        min(v.y for v in sl), max(v.y for v in sl)))

# per-region face counts with a simple predicate to sanity check garment sizes
print("=== FACE COUNTS BY DOMINANT REGION ===")
def face_region(p):
    ds = [dom[i] for i in p.vertices]
    return ds[0] if len(set(ds)) == 1 else "MIXED"
fc = defaultdict(int)
for p in me.polygons:
    fc[face_region(p)] += 1
mix = sum(v for k, v in fc.items() if k == "MIXED")
print("  mixed faces:", mix, "of", len(me.polygons))
for k in sorted(fc, key=lambda k: -fc[k]):
    print("   %-14s %d" % (k, fc[k]))

# material of each region (is M_Joints the joint bands?)
print("=== MATERIAL BY REGION ===")
matreg = defaultdict(lambda: defaultdict(int))
for p in me.polygons:
    matreg[face_region(p)][p.material_index] += 1
for k in sorted(matreg):
    print("   %-14s %s" % (k, dict(matreg[k])))
bpy.ops.wm.quit_blender()
